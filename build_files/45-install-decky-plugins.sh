#!/bin/bash
set -euxo pipefail

# Copy dist from the image build stage, not the source tree.
./install-decky-plugin.sh /ctx/decky/armada-control /packages/decky-dist \
    /usr/share/decky-plugins/armada-control
./install-decky-plugin.sh /ctx/decky/armada-store /packages/decky-store-dist \
    /usr/share/decky-plugins/armada-store
./install-decky-plugin.sh /ctx/decky/armada-emulation /packages/decky-emulation-dist \
    /usr/share/decky-plugins/armada-emulation
# The Store's catalog is also its offline fallback; never ship an empty Store.
test -f /usr/share/decky-plugins/armada-store/catalog-v1.json
chmod 0755 /usr/lib/decky-loader/armada-decky-sync /usr/lib/decky-loader/armada-decky-loader

# One loader per Steam UI; armada-decky-loader installs the matching one.
decky_releases="$(mktemp)"
curl --retry 12 --retry-delay 10 --retry-all-errors -fsSL -o "${decky_releases}" \
    'https://api.github.com/repos/SteamDeckHomebrew/decky-loader/releases?per_page=100'
for ui in webpack vite; do
    release="$(jq -r --arg ui "${ui}" '
        def ver: .tag_name | capture("^v(?<a>[0-9]+)\\.(?<b>[0-9]+)\\.(?<c>[0-9]+)(-pre(?<p>[0-9]+))?$")
            | [(.a, .b, .c | tonumber), (if .p then 0 else 1 end), (.p // "0" | tonumber)];
        [.[] | select(.draft | not) | {r: ., v: ver}
             | select(if $ui == "vite" then .v[0] >= 4 else .v[0] < 4 and (.r.prerelease | not) end)]
        | sort_by([(.r.prerelease | not), .v]) | last | .r
        | [.tag_name, (.assets[] | select(.name == "PluginLoader-arm64") | .browser_download_url, .digest)]
        | @tsv' "${decky_releases}")"
    IFS=$'\t' read -r tag url digest <<<"${release}"
    [[ -n "${tag}" && "${url}" == https://* && "${digest}" == sha256:* ]]
    install -d -m 0755 "/usr/share/decky-loader/${ui}"
    curl --retry 12 --retry-delay 10 --retry-all-errors -fL -o "/usr/share/decky-loader/${ui}/PluginLoader" "${url}"
    sha256sum -c <<<"${digest#sha256:}  /usr/share/decky-loader/${ui}/PluginLoader"
    chmod 0755 "/usr/share/decky-loader/${ui}/PluginLoader"
    printf '%s\n' "${tag}" >"/usr/share/decky-loader/${ui}/.loader.version"
done
rm -f "${decky_releases}"
decky_webpack_tag="$(</usr/share/decky-loader/webpack/.loader.version)"

decky_service_url="https://raw.githubusercontent.com/SteamDeckHomebrew/decky-loader/${decky_webpack_tag}/dist/plugin_loader-release.service"
decky_service_tmp="$(mktemp)"
curl --retry 12 --retry-delay 10 --retry-all-errors -fsSL -o "${decky_service_tmp}" "${decky_service_url}"
sed -i 's#${HOMEBREW_FOLDER}#/var/home/armada/homebrew#g' "${decky_service_tmp}"
install -D -m 0644 "${decky_service_tmp}" /etc/systemd/system/plugin_loader.service
rm -f "${decky_service_tmp}"

systemctl enable armada-decky-sync.service
systemctl enable plugin_loader.service
systemctl enable armada-decky-ui.path
