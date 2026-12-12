#!/bin/bash
# Swap Armada's Qualcomm kernel for switchroot's mainline Linux-NX and add the
# Switch boot glue + firmware. Armada's packages, services and settings stay as-is.
set -euxo pipefail

# Mirrors occasionally serve truncated repo metadata ("Unable to read zchunk
# lead"): drop the cache and try again rather than failing the build.
dnf_retry() {
    local t
    for t in 1 2 3; do
        dnf5 -y --setopt=cachedir=/tmp/dnf-cache "$@" && return 0
        echo "dnf5 failed (attempt $t), clearing metadata cache" >&2
        rm -rf /tmp/dnf-cache
    done
    return 1
}
K=/tmp/switch/kernel
KVER=$(cat "${K}/kernelrelease")

# --- Kernel -------------------------------------------------------------------
# bootc expects exactly one kernel under /usr/lib/modules (same as Armada's
# build_files/20-install-kernel.sh).
rm -rf /usr/lib/modules/*
cp -a "${K}/mods/lib/modules/${KVER}" /usr/lib/modules/
rm -f "/usr/lib/modules/${KVER}/build" "/usr/lib/modules/${KVER}/source"
install -m 0644 "${K}/Image" "/usr/lib/modules/${KVER}/vmlinuz"
install -d "/usr/lib/modules/${KVER}/dtb/nvidia"
install -m 0644 "${K}"/dtb/*.dtb "/usr/lib/modules/${KVER}/dtb/nvidia/"
install -m 0644 "${K}/config" "/usr/lib/modules/${KVER}/config"
depmod -a "${KVER}"

# --- Armada's ARMADA_MARCH packages, rebuilt for ARMv8.0 --------------------------
# Same sources and versions as Armada's (mesa, gamescope, mangohud, fex, ...),
# built with ARMADA_MARCH_OVERRIDE="-march=armv8-a+crc -mtune=cortex-a57": the
# Switch's Cortex-A57 SIGILLs on the stock armv8.2-a builds. Only packages the
# image already has are replaced (same NEVRA, so --replacepkgs).
if compgen -G "/tmp/switch/rpms/*.rpm" >/dev/null; then
    replace=()
    for r in /tmp/switch/rpms/*.rpm; do
        n=$(rpm -qp --qf '%{NAME}' "${r}")
        rpm -q "${n}" >/dev/null 2>&1 && replace+=("${r}")
    done
    rpm -Uvh --replacepkgs --replacefiles --oldpackage "${replace[@]}"
fi

# --- Switch firmware -----------------------------------------------------------
# Armada trims linux-firmware to its own devices. Add the Switch's from Fedora's
# firmware packages (GPU gm20b, Tegra210 XUSB, BCM4356 Wi-Fi, RTL8153 dock
# Ethernet) and switchroot's L4T BSP package (Tegra210B01 XUSB, NVDEC/VIC, Wi-Fi
# NVRAM, Bluetooth patch RAM), unpacked without installing either.
fw=$(mktemp -d)
( cd "${fw}"
  dnf_retry download --arch noarch nvidia-gpu-firmware brcmfmac-firmware linux-firmware
  cat > /etc/yum.repos.d/l4s-bsp.repo <<'REPO'
[l4s-bsp]
name=switchroot L4S BSP
baseurl=https://download.copr.fedorainfracloud.org/results/linux4switch/l4s/fedora-$releasever-$basearch/
gpgcheck=1
gpgkey=https://download.copr.fedorainfracloud.org/results/linux4switch/l4s/pubkey.gpg
enabled=0
REPO
  dnf_retry download --enablerepo=l4s-bsp --arch aarch64 nvidia-l4t-bsp-32.7.6
  rm -f /etc/yum.repos.d/l4s-bsp.repo
  # Verify every package's signature; the COPR key goes into a throwaway keyring,
  # not Armada's.
  keydb=$(mktemp -d)
  rpmkeys --dbpath "${keydb}" --import /etc/pki/rpm-gpg/RPM-GPG-KEY-fedora-$(rpm -E %fedora)-primary
  curl -fsSL https://download.copr.fedorainfracloud.org/results/linux4switch/l4s/pubkey.gpg -o "${keydb}/copr.gpg"
  rpmkeys --dbpath "${keydb}" --import "${keydb}/copr.gpg"
  for r in *.rpm; do rpmkeys --dbpath "${keydb}" -K "$r"; rpm2cpio "$r" | cpio -idm --quiet; done
  rm -rf "${keydb}" )
F=/usr/lib/firmware
S="${fw}/usr/lib/firmware"
find "${S}" \( -path '*gm20b*' -o -name 'brcmfmac4356*' -o -name 'rtl8153*' -o -name '*xusb*' \) | sort
install -d "${F}/nvidia/tegra210" "${F}/nvidia/tegra210b01" "${F}/brcm" "${F}/rtl_nic"
cp -rL "${S}/nvidia/gm20b" "${F}/nvidia/"
install -m 0644 "${S}/tegra21x_xusb_firmware" "${F}/nvidia/tegra210/xusb.bin"
# Fedora ships some of these as symlinks into other directories: copy targets.
cp -L "${S}"/brcm/brcmfmac4356-pcie.bin* "${S}"/brcm/brcmfmac4356-pcie.clm_blob* "${F}/brcm/"
cp -L "${S}"/rtl_nic/rtl8153b-2.fw* "${F}/rtl_nic/"  # dock USB Ethernet
install -m 0644 "${S}/tegra210b01_xusb_firmware" "${F}/nvidia/tegra210b01/xusb.bin"
install -m 0644 "${S}/tegra21x/nvhost_nvdec020_ns.fw" "${F}/nvidia/tegra210/nvdec.bin"
install -m 0644 "${S}/tegra21x/vic04_ucode.bin" "${F}/nvidia/tegra210/vic04_ucode.bin"
# brcmfmac looks for <fw>.<board compatible>.txt, then <fw>.txt.
install -m 0644 "${S}/brcm/brcmfmac4356A3-pcie.txt" "${F}/brcm/brcmfmac4356-pcie.txt"
for b in nintendo,switch nvidia,fric nvidia,odin nvidia,vali; do
    ln -sf brcmfmac4356-pcie.txt "${F}/brcm/brcmfmac4356-pcie.${b}.txt"
done
# Bluetooth: the BCM4356A3 patch the Switch itself loads ("BCM4356A3 UART 37.4
# MHz wlbga_bu"), from switchroot's L4T kernel tree, pinned and checked. The
# BSP's bcm4354.hcd is another part's: hci_bcm's download of it fails (fc4e
# -22) and leaves the controller unresponsive.
bt_commit=6500d468184d6e5b9e32609cf20716867af75a75
bt_ihex=/tmp/BCM4356A3.hcd.ihex
curl -fsSL --retry 3 -o "${bt_ihex}" \
    "https://gitlab.com/api/v4/projects/l4t-community%2Fkernel%2Fl4t-kernel-4.9/repository/files/firmware%2Fbrcm%2FBCM4356A3.hcd.ihex/raw?ref=${bt_commit}"
echo "3a364c3bd0893acd864e315a581fee27b36f2d5f07d4671f18e96a3bf01e2f66  ${bt_ihex}" | sha256sum -c -
python3 - "${bt_ihex}" "${F}/brcm/BCM4356A3.hcd" <<'PYEOF'
import sys
mem, base = {}, 0
for line in open(sys.argv[1]):
    line = line.strip()
    if not line.startswith(':'):
        continue
    b = bytes.fromhex(line[1:])
    assert sum(b) & 0xff == 0, 'ihex checksum'
    n, addr, kind, data = b[0], (b[1] << 8) | b[2], b[3], b[4:4 + b[0]]
    if kind == 0:
        for i, x in enumerate(data):
            mem[base + addr + i] = x
    elif kind == 4:
        base = ((data[0] << 8) | data[1]) << 16
    elif kind == 1:
        break
open(sys.argv[2], 'wb').write(bytes(mem.get(i, 0) for i in range(min(mem), max(mem) + 1)))
PYEOF
echo "761a2c26f2bce5b0c4ed6efa8a3dc07e0ccea1dcd284e82cbfdb421907d27cab  ${F}/brcm/BCM4356A3.hcd" | sha256sum -c -
chmod 0644 "${F}/brcm/BCM4356A3.hcd"
rm -f "${bt_ihex}"
rm -rf "${fw}"
# Uncompressed: nouveau and the BCM4356 drivers failed to load the .xz copies.
find "${F}/nvidia/gm20b" "${F}/nvidia/tegra210" "${F}/nvidia/tegra210b01" "${F}/rtl_nic" \
    "${F}"/brcm/brcmfmac4356-pcie.* -name '*.xz' -exec xz -d -f {} +
# nouveau (GPU), XUSB and Bluetooth are built in and probe from the initramfs,
# before the root filesystem is mounted: their firmware goes in there too.
SWITCH_EARLY_FW=$(find "${F}/nvidia/gm20b" "${F}/nvidia/tegra210" "${F}/nvidia/tegra210b01" \
    "${F}/brcm/BCM4356A3.hcd" -type f | sort | tr '\n' ' ')
ls -laR "${F}/nvidia/tegra210" "${F}/nvidia/tegra210b01" "${F}/brcm" | head -40

# --- hekate / U-Boot boot files ---------------------------------------------------
# mkimage wraps the kernel, initramfs and boot script for switchroot's U-Boot
# (also on the device: boot-update re-wraps each new deployment's initramfs).
dnf_retry --setopt=install_weak_deps=False install uboot-tools
rm -rf /tmp/dnf-cache
# Same layout as switchroot's mainline bootstack; boot-update copies them, the
# deployment's initramfs and an ini to the SD card's FAT32 partition.
B=/usr/lib/armada-switch/boot
install -d "${B}"
mkimage -A arm64 -O linux -T kernel -C none -a 0x80200000 -e 0x80200000 \
    -n "Linux-NX ${KVER}" -d "${K}/Image" "${B}/uImage"
D="/usr/lib/modules/${KVER}/dtb/nvidia"
python3 /tmp/switch/mkdtimg.py "${B}/nx-plat.dtimg" 1000 \
    "${D}/tegra210-odin.dtb:0x4F44494E" \
    "${D}/tegra210b01-odin.dtb:0x4F44494E:0xb01" \
    "${D}/tegra210b01-vali.dtb:0x56414C49" \
    "${D}/tegra210b01-fric.dtb:0x46524947"
sed 's/^setenv id .*$/setenv id SWR-ARM/' /tmp/switch/boot.txt > "${B}/boot.txt"
mkimage -A arm64 -T script -d "${B}/boot.txt" "${B}/boot.scr"
install -m 0644 /tmp/switch/bl31.bin "${B}/bl31.bin"
install -m 0644 "${K}/bl33.bin" "${B}/bl33.bin"
cp "${K}/linux-nx.commit" "${K}/uboot.commit" "${B}/"

cp -a /tmp/switch/system_files/. /
# Small changes to Armada's own files, as patches against the image's current
# version: an Armada update that touches the same lines fails the build here
# instead of being silently replaced by an old copy.
for p in /tmp/switch/armada-patches/*.patch; do
    (cd / && git apply -p1 "${p}") || { echo "ERROR: ${p##*/} no longer applies" >&2; exit 1; }
done
install -D -m 0755 /tmp/switch/bin/joycon-procon /usr/libexec/armada-switch/joycon-procon
# gamescope raises its own scheduling priority when it may, as on SteamOS;
# without it the compositor competes with the game on four slow cores.
setcap cap_sys_nice=eip /usr/bin/gamescope
# Bring-up aid, inert unless the kernel command line has armada.debug: logs to
# the FAT partition and the USB serial console (see debug-addon/).
install -d /usr/lib/armada-switch/debug-initrd
cp -a /tmp/switch/debug-addon/. /usr/lib/armada-switch/debug-initrd/
chmod 0755 /usr/libexec/armada-switch/*
systemctl enable armada-switch-boot-sync.service armada-switch-growfs.service armada-switch-wifi-no-sae.path \
    armada-switch-bluetooth.service armada-switch-auto-brightness.service \
    armada-switch-joycon-procon.service armada-switch-game-memory.service \
    armada-switch-sysext-modules.service

# Services with nothing to do on a Switch: crash reporting (systemd-coredump
# stays), SMART on an SD card, LVM/RAID, printing, NFS, LUKS/TPM, and the
# Qualcomm-only Armada units (Snapdragon sensor core, ABL/EFI boot sync,
# legacy ESP rename), and tuned, a second power manager beside armada-powerd
# that cost ~6 s on the boot's critical path; and daemons for hardware a
# Switch lacks (modem, smart cards), mDNS, and iio-sensor-proxy, whose only
# use here would be rotating the desktop; and Armada's controller-type,
# which picks InputPlumber targets, and InputPlumber itself: the rail
# Joy-Cons are a Pro Controller and Bluetooth ones go to Steam directly. Masked, not removed: the OS image
# stays Armada's.
systemctl mask \
    abrtd.service abrt-oops.service abrt-vmcore.service abrt-xorg.service \
    smartd.service lm_sensors.service \
    lvm2-monitor.service lvm-devices-import.path lvm-devices-import.service \
    dm-event.socket lvm2-lvmpolld.socket mdmonitor.service raid-check.timer \
    cups.service cups.socket cups.path \
    sssd.service \
    nfs-client.target rpc-statd-notify.service gssproxy.service \
    var-lib-nfs-rpc_pipefs.mount rpc_pipefs.target \
    clevis-luks-askpass.path systemd-tpm2-clear.service unbound-anchor.timer \
    armada-ssc.service armada-bootimg-sync.service armada-esp-rename.service \
    tuned.service tuned-ppd.service armada-controller-type.service \
    inputplumber.service inputplumber-suspend.service \
    iio-sensor-proxy.service ModemManager.service avahi-daemon.service avahi-daemon.socket \
    passim.service pcscd.service pcscd.socket abrt-dbus.service

# Vulkan ICDs other than the Switch GPU's: the loader opens every listed
# driver at each vkCreateInstance, and lavapipe would let an app silently
# fall back to software rendering. Only NVK (nouveau) stays.
for icd in /usr/share/vulkan/icd.d/*.json; do
    case "${icd##*/}" in
        nouveau_icd.*) ;;
        *) rm -f "$icd" ;;
    esac
done

# Firmware for hardware a Switch does not have: Qualcomm (Armada's Snapdragon
# handhelds), Atheros/QCA Wi-Fi and Intel NPU, about 800 MB per deployment.
# --nodeps: linux-firmware lists atheros-firmware, but nothing loads it here.
rpm -e --nodeps qcom-firmware atheros-firmware intel-npu-firmware
rm -rf /usr/lib/firmware/qcom /usr/lib/firmware/qca /usr/lib/firmware/ath*k

# FEX on the Cortex-A57: no RCpc loads, so emulating x86 memory ordering
# (TSO) costs every guest memory access. Games default to Armada's "Fast"
# profile (no TSO); a game that crashes without it can pick "Default" or
# "Compatible" in Armada's game settings.
python3 - <<'PY'
import json
for path, update in (
    ("/usr/share/armada/game-tweaks.json", lambda d: d["global"].update(fexProfile="fast")),
    ("/usr/share/fex-emu/Config.json", lambda d: d["Config"].update(
        TSOEnabled="0", VectorTSOEnabled="0", MemcpySetTSOEnabled="0",
        HalfBarrierTSOEnabled="0", Multiblock="1")),
):
    with open(path) as f:
        data = json.load(f)
    update(data)
    with open(path, "w") as f:
        json.dump(data, f, indent=2)
        f.write("\n")
PY

# --- initramfs: Armada's own dracut invocation (build_files/55-generate-initramfs.sh),
# for the new kernel. Mainline unpacks zstd and mounts composefs, so the stock
# ostree/composefs boot path is used unchanged.
mkdir -p /var/roothome
dracut --force --no-hostonly --reproducible --kver "${KVER}" \
    --add ostree --add armada-splash --add armada-ostree-fallback \
    --install "${SWITCH_EARLY_FW}" --install "mountpoint sync" \
    --include /usr/lib/armada-switch/debug-initrd / \
    "/usr/lib/modules/${KVER}/initramfs.img" "${KVER}"
initrd_list=$(lsinitrd "/usr/lib/modules/${KVER}/initramfs.img")
for f in usr/lib/ostree/ostree-prepare-root usr/libexec/armada/armada-splash \
    usr/lib/systemd/system/armada-switch-debug-inject.service usr/lib/armada-switch-debug/debuglog \
    usr/lib/systemd/system/armada-switch-fat-early.service usr/lib/systemd/system/initrd.target.wants/armada-switch-fat-early.service \
    usr/lib/firmware/nvidia/gm20b/gr/sw_ctx.bin usr/lib/firmware/nvidia/tegra210b01/xusb.bin usr/lib/firmware/brcm/BCM4356A3.hcd usr/bin/mountpoint; do
    grep -qF -- "${f}" <<<"${initrd_list}" || { echo "ERROR: ${f} missing from initramfs" >&2; exit 1; }
done
