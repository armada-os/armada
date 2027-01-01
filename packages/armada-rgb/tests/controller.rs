use armada_rgb::{
    ChannelBackend, ColorCorrection, Controller, LightingBackend, LightingConfig, MulticolorBackend,
};
use std::fs;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static NEXT: AtomicU64 = AtomicU64::new(0);

struct Fixture {
    root: PathBuf,
    backlight: PathBuf,
    config: PathBuf,
    dev: PathBuf,
    leds: PathBuf,
    model: PathBuf,
    profiles: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let nonce: u128 = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root: PathBuf = std::env::temp_dir().join(format!(
            "rgb-test-{}-{nonce}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let leds: PathBuf = root.join("leds");
        let backlight: PathBuf = root.join("backlight");
        fs::create_dir_all(&leds).unwrap();
        fs::create_dir_all(backlight.join("panel")).unwrap();
        fs::write(backlight.join("panel/brightness"), "50").unwrap();
        fs::write(backlight.join("panel/max_brightness"), "100").unwrap();

        let fixture = Self {
            config: root.join("etc/rgb.json"),
            backlight,
            dev: root.join("dev"),
            leds,
            model: root.join("model"),
            profiles: root.join("profiles.json"),
            root,
        };
        fs::write(&fixture.model, b"Test Device\0").unwrap();
        fixture
    }

    fn controller(&self, targets: &[String]) -> Controller {
        let backend: MulticolorBackend =
            MulticolorBackend::new(self.leds.clone(), targets.to_vec());
        Controller::new(self.config.clone(), LightingBackend::Multicolor(backend))
    }

    fn target(&self, name: &str, order: &str, maximum: &str) {
        let path: PathBuf = self.leds.join(name);
        fs::create_dir_all(&path).unwrap();
        fs::write(path.join("multi_index"), order).unwrap();
        fs::write(path.join("max_brightness"), maximum).unwrap();
        fs::write(path.join("multi_intensity"), "unchanged\n").unwrap();
        fs::write(path.join("brightness"), "unchanged\n").unwrap();
    }

    fn channel_target(&self, name: &str, maximum: &str) {
        let path: PathBuf = self.leds.join(name);
        fs::create_dir_all(&path).unwrap();
        fs::write(path.join("max_brightness"), maximum).unwrap();
        fs::write(path.join("brightness"), "unchanged\n").unwrap();
    }

    fn serial_target(&self, name: &str) -> PathBuf {
        fs::create_dir_all(&self.dev).unwrap();
        let path: PathBuf = self.dev.join(name);
        fs::write(&path, b"").unwrap();
        path
    }

    fn value(&self, target: &str, attribute: &str) -> String {
        fs::read_to_string(self.leds.join(target).join(attribute))
            .unwrap()
            .lines()
            .next()
            .unwrap()
            .into()
    }

    fn command(&self, backend: &str, targets: &[&str], correction: Option<&str>) -> Command {
        let correction: Option<ColorCorrection> = correction.map(|value| value.parse().unwrap());
        let catalog = serde_json::json!({
            "version": 1,
            "profiles": [{
                "models": ["Test Device"],
                "backend": {
                    "type": backend,
                    "targets": targets,
                },
                "correction": correction,
            }],
        });
        fs::write(&self.profiles, serde_json::to_vec(&catalog).unwrap()).unwrap();
        self.binary()
    }

    fn serial_command(&self) -> Command {
        self.serial_command_for("AYANEO Pocket MICRO 2")
    }

    fn serial_command_for(&self, model: &str) -> Command {
        fs::write(&self.model, format!("{model}\0")).unwrap();
        fs::write(&self.profiles, include_bytes!("../profiles.json")).unwrap();
        self.binary()
    }

    fn binary(&self) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_armada-rgb"));
        command
            .env("ARMADA_RGB_CONFIG_PATH", &self.config)
            .env("ARMADA_RGB_SYSFS_ROOT", &self.leds)
            .env("ARMADA_BACKLIGHT_ROOT", &self.backlight)
            .env("ARMADA_RGB_DEV_ROOT", &self.dev)
            .env("ARMADA_RGB_MODEL_PATH", &self.model)
            .env("ARMADA_RGB_PROFILES_PATH", &self.profiles);
        command
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn enabled(color: &str, brightness: u8) -> LightingConfig {
    LightingConfig {
        version: 1,
        enabled: true,
        link_brightness: false,
        brightness,
        max_brightness: 25,
        color: color.into(),
        saturation: 100,
        correction: None,
    }
}

#[test]
fn defaults_and_config_round_trip() {
    let fixture: Fixture = Fixture::new();
    fixture.target("rgb:l1", "blue green red", "255");
    let controller: Controller = fixture.controller(&["rgb:l1".into()]);

    let defaults: LightingConfig = controller.get().unwrap();
    assert!(!defaults.enabled);
    assert_eq!(defaults.brightness, 25);

    let saved: LightingConfig = controller.set(enabled("abcdef", 40)).unwrap();
    assert_eq!(saved.color, "ABCDEF");
    assert_eq!(controller.get().unwrap(), saved);
    assert!(!fixture.config.with_extension("tmp").exists());
}

#[test]
fn thor_bgr_targets_do_not_touch_other_leds() {
    let fixture: Fixture = Fixture::new();
    let targets: Vec<String> = ["l1", "l2", "l3", "l4", "r1", "r2", "r3", "r4"]
        .map(|name| format!("rgb:{name}"))
        .into();
    for target in &targets {
        fixture.target(target, "blue green red", "255");
    }
    fixture.target("power-led", "red green blue", "511");
    let controller: Controller = fixture.controller(&targets);

    controller.set(enabled("FF8000", 25)).unwrap();

    for target in targets {
        assert_eq!(fixture.value(&target, "multi_intensity"), "0 55 255");
        assert_eq!(fixture.value(&target, "brightness"), "64");
    }
    assert_eq!(fixture.value("power-led", "brightness"), "unchanged");
}

#[test]
fn saturation_is_applied_to_multicolor_output() {
    let fixture: Fixture = Fixture::new();
    fixture.target("rgb:l1", "blue green red", "255");

    let output: std::process::Output = fixture
        .command("multicolor", &["rgb:l1"], None)
        .args([
            "set",
            "--color",
            "FF0000",
            "--saturation",
            "50",
            "--brightness",
            "100",
        ])
        .output()
        .unwrap();

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(fixture.value("rgb:l1", "multi_intensity"), "55 55 255");
}

#[test]
fn linked_brightness_scales_output_without_changing_saved_config() {
    let fixture: Fixture = Fixture::new();
    fixture.target("rgb:l1", "blue green red", "255");

    let output: std::process::Output = fixture
        .command("multicolor", &["rgb:l1"], None)
        .args([
            "set",
            "--enabled",
            "true",
            "--link-brightness",
            "true",
            "--max-brightness",
            "50",
            "--color",
            "FF0000",
            "--brightness",
            "80",
        ])
        .output()
        .unwrap();

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let saved: LightingConfig = serde_json::from_slice(&output.stdout).unwrap();
    assert!(saved.enabled);
    assert!(saved.link_brightness);
    assert_eq!(saved.max_brightness, 50);
    assert_eq!(saved.brightness, 80);
    assert_eq!(fixture.value("rgb:l1", "multi_intensity"), "0 0 255");
    assert_eq!(fixture.value("rgb:l1", "brightness"), "64");

    let output: std::process::Output = fixture
        .command("multicolor", &["rgb:l1"], None)
        .arg("get")
        .output()
        .unwrap();
    let persisted: LightingConfig = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(persisted, saved);
}

#[test]
fn odin3_channel_targets_do_not_touch_other_leds() {
    let fixture: Fixture = Fixture::new();
    let targets: Vec<String> = [
        "red=l:r1",
        "red=r:r1",
        "green=l:g1",
        "green=r:g1",
        "blue=l:b1",
        "blue=r:b1",
    ]
    .map(str::to_owned)
    .into();
    for target in ["l:r1", "r:r1", "l:g1", "r:g1", "l:b1", "r:b1"] {
        fixture.channel_target(target, "255");
    }
    fixture.channel_target("power-led", "255");
    let backend: ChannelBackend = ChannelBackend::new(fixture.leds.clone(), targets);
    let controller: Controller =
        Controller::new(fixture.config.clone(), LightingBackend::Channels(backend));

    controller.set(enabled("FF8000", 25)).unwrap();

    for target in ["l:r1", "r:r1"] {
        assert_eq!(fixture.value(target, "brightness"), "64");
    }
    for target in ["l:g1", "r:g1"] {
        assert_eq!(fixture.value(target, "brightness"), "14");
    }
    for target in ["l:b1", "r:b1"] {
        assert_eq!(fixture.value(target, "brightness"), "0");
    }
    assert_eq!(fixture.value("power-led", "brightness"), "unchanged");

    controller.off().unwrap();
    for target in ["l:r1", "r:r1", "l:g1", "r:g1", "l:b1", "r:b1"] {
        assert_eq!(fixture.value(target, "brightness"), "0");
    }
}

#[test]
fn cli_supports_channel_backend() {
    let fixture: Fixture = Fixture::new();
    for target in ["l:r1", "l:g1", "l:b1"] {
        fixture.channel_target(target, "255");
    }
    let output: std::process::Output = fixture
        .command(
            "channels",
            &["red=l:r1", "green=l:g1", "blue=l:b1"],
            Some("always:0,20,20"),
        )
        .args(["set", "--color", "00ffff", "--brightness", "100"])
        .output()
        .unwrap();

    assert!(output.status.success());
    assert_eq!(fixture.value("l:r1", "brightness"), "0");
    assert_eq!(fixture.value("l:g1", "brightness"), "154");
    assert_eq!(fixture.value("l:b1", "brightness"), "154");
}

#[test]
fn air_y_pro_profile_controls_both_aw20036_rings_and_logo() {
    assert_mangmi_profile("MANGMI Air Y Pro", 18);
}

#[test]
fn pocket_max_profile_controls_both_aw20036_rings_without_logo() {
    assert_mangmi_profile("MANGMI Pocket Max", 16);
}

fn assert_mangmi_profile(model: &str, led_count: usize) {
    let fixture: Fixture = Fixture::new();
    fs::write(&fixture.model, format!("{model}\0")).unwrap();
    fs::write(&fixture.profiles, include_bytes!("../profiles.json")).unwrap();

    for index in 0..led_count {
        for color in ["red", "green", "blue"] {
            fixture.channel_target(&format!("{color}:indicator-{index}"), "255");
        }
    }

    let output: std::process::Output = Command::new(env!("CARGO_BIN_EXE_armada-rgb"))
        .env("ARMADA_RGB_CONFIG_PATH", &fixture.config)
        .env("ARMADA_RGB_SYSFS_ROOT", &fixture.leds)
        .env("ARMADA_RGB_MODEL_PATH", &fixture.model)
        .env("ARMADA_RGB_PROFILES_PATH", &fixture.profiles)
        .args(["set", "--color", "FF8000", "--brightness", "25"])
        .output()
        .unwrap();

    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    for index in 0..led_count {
        assert_eq!(
            fixture.value(&format!("red:indicator-{index}"), "brightness"),
            "64"
        );
        assert_eq!(
            fixture.value(&format!("green:indicator-{index}"), "brightness"),
            "14"
        );
        assert_eq!(
            fixture.value(&format!("blue:indicator-{index}"), "brightness"),
            "0"
        );
    }
}

#[test]
fn pocket_micro2_profile_sends_static_frames_to_the_mcu() {
    let fixture: Fixture = Fixture::new();
    let tty: PathBuf = fixture.serial_target("ttyHS2");
    let run = |args: &[&str]| fixture.serial_command().args(args).output().unwrap();

    let output: std::process::Output = run(&["set", "--color", "FF8000", "--brightness", "25"]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let frame: [u8; 11] = [0xF7, 0x01, 0x40, 0x20, 0x00, 0, 0, 0, 0, 0x61, 0xED];
    assert_eq!(fs::read(&tty).unwrap(), frame.repeat(3));

    let output: std::process::Output = run(&["off"]);
    assert!(output.status.success());
    let frame: [u8; 11] = [0xF7, 0x01, 0, 0, 0, 0, 0, 0, 0, 0x01, 0xED];
    assert_eq!(fs::read(&tty).unwrap(), frame.repeat(3));
}

#[test]
fn pocket_s2_protocol_sends_static_frames_to_the_mcu() {
    for model in ["AYANEO Pocket DMG", "AYANEO Pocket S2"] {
        assert_pocket_s2_frames(model);
    }
}

fn assert_pocket_s2_frames(model: &str) {
    let fixture: Fixture = Fixture::new();
    let tty: PathBuf = fixture.serial_target("ttyHS0");
    let run = |args: &[&str]| {
        fixture
            .serial_command_for(model)
            .args(args)
            .output()
            .unwrap()
    };

    let output: std::process::Output = run(&["set", "--color", "FF0000", "--brightness", "100"]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let frame: [u8; 27] = [
        0xF7, 0x00, 0x1C, 0x20, 0x01, 0x80, 0x00, 0x81, 0x00, 0x8B, 0x0F, 0x88, 0xFF, 0x89, 0x00,
        0x8A, 0x00, 0x86, 0xFF, 0x87, 0xFF, 0x58, 0x08, 0x45, 0x00, 0x22, 0xED,
    ];
    assert_eq!(fs::read(&tty).unwrap(), frame.repeat(3));

    let output: std::process::Output = run(&["off"]);
    assert!(output.status.success());
    let frame: [u8; 27] = [
        0xF7, 0x00, 0x1C, 0x20, 0x01, 0x80, 0x00, 0x81, 0x00, 0x8B, 0x0F, 0x88, 0x00, 0x89, 0x00,
        0x8A, 0x00, 0x86, 0x00, 0x87, 0x00, 0x58, 0x08, 0x45, 0x00, 0x25, 0xED,
    ];
    assert_eq!(fs::read(&tty).unwrap(), frame.repeat(3));
}

#[test]
fn sleep_blanks_the_mcu_without_saving() {
    let fixture: Fixture = Fixture::new();
    let tty: PathBuf = fixture.serial_target("ttyHS2");
    let run = |args: &[&str]| fixture.serial_command().args(args).output().unwrap();

    let output: std::process::Output = run(&["set", "--color", "FF8000", "--brightness", "25"]);
    assert!(output.status.success());
    let saved: Vec<u8> = fs::read(&fixture.config).unwrap();

    let output: std::process::Output = run(&["sleep"]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let frame: [u8; 11] = [0xF7, 0x01, 0, 0, 0, 0, 0, 0, 0, 0x01, 0xED];
    assert_eq!(fs::read(&tty).unwrap(), frame.repeat(3));
    assert_eq!(fs::read(&fixture.config).unwrap(), saved);
}

#[test]
fn sleep_leaves_kernel_led_backends_alone() {
    let fixture: Fixture = Fixture::new();
    for target in ["l:r1", "l:g1", "l:b1"] {
        fixture.channel_target(target, "255");
    }
    let backend: ChannelBackend = ChannelBackend::new(
        fixture.leds.clone(),
        vec!["red=l:r1".into(), "green=l:g1".into(), "blue=l:b1".into()],
    );
    let controller: Controller =
        Controller::new(fixture.config.clone(), LightingBackend::Channels(backend));

    controller.sleep().unwrap();
    for target in ["l:r1", "l:g1", "l:b1"] {
        assert_eq!(fixture.value(target, "brightness"), "unchanged");
    }
    assert!(!fixture.config.exists());

    fixture.target("rgb:l1", "blue green red", "255");
    fixture.controller(&["rgb:l1".into()]).sleep().unwrap();
    assert_eq!(fixture.value("rgb:l1", "brightness"), "unchanged");
    assert_eq!(fixture.value("rgb:l1", "multi_intensity"), "unchanged");
}

#[test]
fn wake_leaves_kernel_led_backends_alone() {
    let fixture: Fixture = Fixture::new();
    let targets: [&str; 3] = ["red=l:r1", "green=l:g1", "blue=l:b1"];
    for target in ["l:r1", "l:g1", "l:b1"] {
        fixture.channel_target(target, "255");
    }

    let output: std::process::Output = fixture
        .command("channels", &targets, None)
        .arg("wake")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    for target in ["l:r1", "l:g1", "l:b1"] {
        assert_eq!(fixture.value(target, "brightness"), "unchanged");
        assert_eq!(fixture.value(target, "max_brightness"), "255");
    }
    assert!(!fixture.config.exists());
}

#[test]
fn wake_resends_the_saved_color_to_the_mcu() {
    let fixture: Fixture = Fixture::new();
    let tty: PathBuf = fixture.serial_target("ttyHS2");
    let run = |args: &[&str]| fixture.serial_command().args(args).output().unwrap();

    let output: std::process::Output = run(&["set", "--color", "FF8000", "--brightness", "25"]);
    assert!(output.status.success());
    let saved: Vec<u8> = fs::read(&fixture.config).unwrap();
    let output: std::process::Output = run(&["sleep"]);
    assert!(output.status.success());

    fs::write(&tty, b"").unwrap();
    let output: std::process::Output = run(&["wake"]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let frame: [u8; 11] = [0xF7, 0x01, 0x40, 0x20, 0x00, 0, 0, 0, 0, 0x61, 0xED];
    assert_eq!(fs::read(&tty).unwrap(), frame.repeat(3));
    assert_eq!(fs::read(&fixture.config).unwrap(), saved);
}

#[test]
fn charging_led_restore_error_does_not_block_stick_lighting() {
    let fixture = Fixture::new();
    let tty = fixture.serial_target("ttyHS2");
    let run = |args: &[&str]| fixture.serial_command().args(args).output().unwrap();
    assert!(run(&["set", "--color", "FF8000", "--brightness", "25"]).status.success());
    let lit = fs::read(&tty).unwrap();
    fs::write(fixture.config.with_file_name("charging-led.json"), "{").unwrap();

    let off_frame = [0xF7, 0x01, 0, 0, 0, 0, 0, 0, 0, 0x01, 0xED];
    for (action, expected) in [("sleep", off_frame.repeat(3)), ("wake", lit)] {
        let output = run(&[action]);
        assert!(!output.status.success());
        assert!(String::from_utf8_lossy(&output.stderr).contains("restore charging LED"));
        assert_eq!(fs::read(&tty).unwrap(), expected);
    }
}

#[test]
fn correction_preserves_the_user_color() {
    let fixture: Fixture = Fixture::new();
    fixture.target("rgb:sticks", "red green blue", "255");
    let run = |color: &str, correction: Option<&str>| {
        let mut command: Command =
            fixture.command("multicolor", &["rgb:sticks"], Some("red:0,20,20"));
        command.args(["set", "--color", color, "--brightness", "100"]);
        if let Some(correction) = correction {
            command.args(["--correction", correction]);
        }
        command.output().unwrap()
    };

    let output: std::process::Output = run("FFFF00", None);
    let config: LightingConfig = serde_json::from_slice(&output.stdout).unwrap();
    assert!(output.status.success());
    assert_eq!(config.color, "FFFF00");
    assert_eq!(config.correction.unwrap().green, 20);
    assert_eq!(fixture.value("rgb:sticks", "multi_intensity"), "255 154 0");

    let output: std::process::Output = run("00FFFF", Some("red:10,30,40"));
    assert!(output.status.success());
    assert_eq!(fixture.value("rgb:sticks", "multi_intensity"), "0 255 255");

    let output: std::process::Output = run("FFFFFF", None);
    let config: LightingConfig = serde_json::from_slice(&output.stdout).unwrap();
    assert!(output.status.success());
    assert_eq!(config.correction.unwrap().green, 30);
}

#[test]
fn target_errors_happen_before_writes() {
    let fixture: Fixture = Fixture::new();
    fixture.target("rgb:l1", "blue green red", "255");
    let targets: Vec<String> = vec!["rgb:l1".into(), "rgb:missing".into()];
    let controller: Controller = fixture.controller(&targets);

    assert!(controller.set(enabled("FFFFFF", 25)).is_err());
    assert_eq!(fixture.value("rgb:l1", "brightness"), "unchanged");
    assert!(!fixture.config.exists());
}

#[test]
fn preflight_rejects_an_unwritable_target() {
    let fixture: Fixture = Fixture::new();
    fixture.target("rgb:l1", "blue green red", "255");
    fixture.target("rgb:r1", "blue green red", "255");
    fs::set_permissions(
        fixture.leds.join("rgb:r1/multi_intensity"),
        fs::Permissions::from_mode(0o444),
    )
    .unwrap();
    let targets: Vec<String> = vec!["rgb:l1".into(), "rgb:r1".into()];
    let controller: Controller = fixture.controller(&targets);

    assert!(controller.set(enabled("FF0000", 10)).is_err());
    assert_eq!(fixture.value("rgb:l1", "brightness"), "unchanged");
    assert!(!fixture.config.exists());
}

#[test]
fn partial_writes_leave_targets_off() {
    let fixture: Fixture = Fixture::new();
    fixture.target("rgb:l1", "blue green red", "255");
    fixture.target("rgb:r1", "blue green red", "255");
    let brightness: PathBuf = fixture.leds.join("rgb:r1/brightness");
    fs::remove_file(&brightness).unwrap();
    symlink("/dev/full", brightness).unwrap();
    let targets: Vec<String> = vec!["rgb:l1".into(), "rgb:r1".into()];
    let controller: Controller = fixture.controller(&targets);

    assert!(controller.set(enabled("FF0000", 10)).is_err());
    assert_eq!(fixture.value("rgb:l1", "brightness"), "0");
    assert!(!fixture.config.exists());
}

#[test]
fn off_is_persistent_and_only_needs_brightness() {
    let fixture: Fixture = Fixture::new();
    fixture.target("rgb:l1", "blue green red", "100");
    let controller: Controller = fixture.controller(&["rgb:l1".into()]);
    controller.set(enabled("00FF00", 30)).unwrap();

    fs::write(fixture.leds.join("rgb:l1/multi_index"), "not rgb").unwrap();
    fs::write(fixture.leds.join("rgb:l1/max_brightness"), "zero").unwrap();
    let config: LightingConfig = controller.off().unwrap();

    assert!(!config.enabled);
    assert!(!controller.get().unwrap().enabled);
    assert_eq!(fixture.value("rgb:l1", "brightness"), "0");
}

#[test]
fn unsupported_devices_are_ignored_during_boot() {
    let fixture: Fixture = Fixture::new();
    fixture.target("power-led", "red green blue", "511");
    let controller: Controller = Controller::new(
        fixture.config.clone(),
        LightingBackend::Unsupported("not configured".into()),
    );

    assert_eq!(controller.apply().unwrap(), Some("not configured".into()));
    assert!(controller.set(enabled("FFFFFF", 25)).is_err());
    assert_eq!(fixture.value("power-led", "brightness"), "unchanged");
}

#[test]
fn cli_sets_gets_and_turns_off() {
    let fixture: Fixture = Fixture::new();
    fixture.target("rgb:l1", "blue green red", "255");
    let run = |args: &[&str]| {
        fixture
            .command("multicolor", &["rgb:l1"], None)
            .args(args)
            .output()
            .unwrap()
    };

    let output: std::process::Output = run(&["set", "--color", "aa00ff", "--brightness", "7"]);
    assert!(output.status.success());
    let config: LightingConfig = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(config.color, "AA00FF");
    assert!(config.enabled);

    let output: std::process::Output = run(&["off"]);
    assert!(output.status.success());
    let config: LightingConfig = serde_json::from_slice(&output.stdout).unwrap();
    assert!(!config.enabled);

    let output: std::process::Output = run(&["get"]);
    let config: LightingConfig = serde_json::from_slice(&output.stdout).unwrap();
    assert!(!config.enabled);

    let output: std::process::Output = run(&["set", "--color", "FFFFFF", "--brightness", "101"]);
    assert!(!output.status.success());
}

#[test]
fn cli_reports_profile_support() {
    let fixture: Fixture = Fixture::new();
    let output: std::process::Output = fixture
        .command("multicolor", &["rgb:l1"], None)
        .arg("supported")
        .output()
        .unwrap();
    assert!(output.status.success());

    fs::write(&fixture.model, b"Unknown Device\0").unwrap();
    let output: std::process::Output = fixture
        .command("multicolor", &["rgb:l1"], None)
        .arg("supported")
        .output()
        .unwrap();
    assert!(!output.status.success());
}

#[test]
fn charging_led_restores_off_without_changing_cosmetic_settings() {
    let fixture = Fixture::new();
    let run = |args: &[&str]| {
        let output = fixture.binary().args(args).output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap()
    };
    assert_eq!(run(&["charging-led"]).trim(), r#"{"enabled":null}"#);
    fixture.target("rgb:charging", "red green blue", "511");
    let trigger = fixture.leds.join("rgb:charging/trigger");
    let automatic = "battery-charging-orange-full-green";
    fs::write(&trigger, format!("none [{automatic}]")).unwrap();
    assert_eq!(run(&["charging-led"]).trim(), r#"{"enabled":true}"#);
    run(&["charging-led", "--enabled", "false"]);
    assert_eq!(fixture.value("rgb:charging", "trigger"), "none");
    assert_eq!(fixture.value("rgb:charging", "brightness"), "0");
    assert!(!fixture.config.exists());

    for action in ["restore-charging-led", "sleep", "wake"] {
        fs::write(&trigger, format!("none [{automatic}]")).unwrap();
        fs::write(fixture.leds.join("rgb:charging/brightness"), "255").unwrap();
        assert_eq!(run(&["charging-led"]).trim(), r#"{"enabled":false}"#);
        run(&[action]);
        assert_eq!(fixture.value("rgb:charging", "trigger"), "none");
        assert_eq!(fixture.value("rgb:charging", "brightness"), "0");
    }
    fs::write(&trigger, format!("[none] {automatic}")).unwrap();
    run(&["charging-led", "--enabled", "true"]);
    assert_eq!(fixture.value("rgb:charging", "trigger"), automatic);
}

#[test]
fn charging_led_maps_slider_values_when_setting_and_restoring() {
    let fixture = Fixture::new();
    fixture.target("rgb:charging", "red green blue", "511");
    let led = fixture.leds.join("rgb:charging");
    fs::write(led.join("trigger"), "none [battery-charging-orange-full-green]").unwrap();
    let level = led.join("charging_brightness");
    let run = |args: &[&str]| {
        let output = fixture.binary().args(args).output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap()
    };

    for (slider, actual) in [("0", "0"), ("1", "3"), ("2", "4"), ("50", "51"), ("100", "100")] {
        fs::write(&level, "100").unwrap();
        run(&["charging-led", "--brightness", slider]);
        assert_eq!(fs::read_to_string(&level).unwrap(), actual);
        assert_eq!(
            run(&["charging-led"]).trim(),
            format!(r#"{{"enabled":true,"brightness":{slider}}}"#)
        );
        for action in ["restore-charging-led", "sleep", "wake"] {
            fs::write(&level, "100").unwrap();
            run(&[action]);
            assert_eq!(fs::read_to_string(&level).unwrap(), actual);
        }
    }

    fs::write(&level, "100\n").unwrap();
    run(&["restore-charging-led"]);
    assert_eq!(fs::read_to_string(&level).unwrap(), "100\n");
}

#[test]
fn charging_led_reports_both_save_and_rollback_failures() {
    let fixture = Fixture::new();
    fixture.target("rgb:charging", "red green blue", "511");
    let led = fixture.leds.join("rgb:charging");
    fs::write(led.join("trigger"), "none [battery-charging-orange-full-green]").unwrap();
    fs::create_dir(led.join("charging_brightness")).unwrap();
    let saved = fixture.config.with_file_name("charging-led.json");
    fs::create_dir_all(saved.with_extension("tmp")).unwrap();
    let settings = r#"{"enabled":true,"brightness":100}"#;
    fs::write(&saved, settings).unwrap();

    let output = fixture
        .binary()
        .args(["charging-led", "--enabled", "false"])
        .output()
        .unwrap();
    assert!(!output.status.success());
    let error = String::from_utf8_lossy(&output.stderr);
    assert!(error.contains("write temporary RGB config"), "{error}");
    assert!(error.contains("read charging LED brightness"), "{error}");
    assert_eq!(fs::read_to_string(saved).unwrap(), settings);
}
