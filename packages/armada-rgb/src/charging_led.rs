use crate::config;
use crate::runtime::{config_path, sysfs_root};
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::ErrorKind;
use std::path::Path;

const TRIGGER: &str = "battery-charging-orange-full-green";
const ACTIVE_TRIGGER: &str = "[battery-charging-orange-full-green]";
const BRIGHTNESS: &str = "charging_brightness";
// Below 3%, the indicator can be dark or lose its charging color.
const MIN_VISIBLE_BRIGHTNESS: u16 = 3;

#[derive(Clone, Copy, Serialize, Deserialize)]
struct Settings {
    enabled: bool,
    brightness: u8,
}

impl Settings {
    fn load(path: &Path) -> Result<Self> {
        match fs::read(path) {
            Ok(bytes) => {
                let settings: Self = serde_json::from_slice(&bytes)?;
                ensure!(settings.brightness <= 100, "invalid saved charging LED brightness");
                Ok(settings)
            }
            Err(err) if err.kind() == ErrorKind::NotFound => Ok(Self {
                enabled: !path.with_file_name("charging-led-off").try_exists()?,
                brightness: 100,
            }),
            Err(err) => Err(err.into()),
        }
    }

    fn trigger_brightness(self) -> u16 {
        if self.brightness == 0 {
            return 0;
        }
        let offset = u16::from(self.brightness) - 1;
        MIN_VISIBLE_BRIGHTNESS + (offset * (100 - MIN_VISIBLE_BRIGHTNESS) + 99 / 2) / 99
    }

    fn apply(self, led: &Path, triggers: &str) -> Result<()> {
        if !self.enabled {
            fs::write(led.join("trigger"), "none").context("disable charging trigger")?;
            fs::write(led.join("brightness"), "0").context("turn off charging LED")?;
            return Ok(());
        }
        if !triggers.split_whitespace().any(|trigger| trigger == ACTIVE_TRIGGER) {
            fs::write(led.join("trigger"), TRIGGER).context("enable charging trigger")?;
        }
        let level = led.join(BRIGHTNESS);
        match fs::read_to_string(&level) {
            Ok(current) => {
                let target = self.trigger_brightness().to_string();
                if current.trim() != target {
                    fs::write(level, target).context("set charging LED brightness")?;
                }
            }
            Err(err) if err.kind() == ErrorKind::NotFound => {}
            Err(err) => return Err(err).context("read charging LED brightness"),
        }
        Ok(())
    }
}

fn has_charging_trigger(triggers: &str) -> bool {
    triggers
        .split_whitespace()
        .any(|trigger| trigger == TRIGGER || trigger == ACTIVE_TRIGGER)
}

fn triggers(led: &Path) -> Result<String> {
    match fs::read_to_string(led.join("trigger")) {
        Ok(value) => Ok(value),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(String::new()),
        Err(err) => Err(err).context("read charging LED triggers"),
    }
}

#[derive(Default, Serialize)]
pub struct State {
    enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    brightness: Option<u8>,
}

pub fn configure(enabled: Option<bool>, brightness: Option<u8>) -> Result<State> {
    let led = sysfs_root().join("rgb:charging");
    let path = config_path().with_file_name("charging-led.json");
    let writing = enabled.is_some() || brightness.is_some();
    let dir = path.parent().context("missing charging LED config directory")?;
    let _lock = if writing {
        fs::create_dir_all(dir)?;
        let lock = File::open(dir)?;
        lock.lock()?;
        Some(lock)
    } else {
        None
    };
    let available = triggers(&led)?;
    if !has_charging_trigger(&available) {
        ensure!(!writing, "charging LED unavailable");
        return Ok(State::default());
    }
    let saved = Settings::load(&path)?;
    let next = Settings {
        enabled: enabled.unwrap_or(saved.enabled),
        brightness: brightness.unwrap_or(saved.brightness),
    };
    ensure!(next.brightness <= 100, "charging LED brightness must be 0 to 100");
    if writing {
        let apply_and_save = || -> Result<()> {
            next.apply(&led, &available)?;
            if brightness.is_some() && next.enabled {
                ensure!(led.join(BRIGHTNESS).try_exists()?, "charging trigger does not support dimming");
            }
            config::save(&path, &next)?;
            Ok(())
        };
        if let Err(err) = apply_and_save() {
            triggers(&led)
                .and_then(|available| saved.apply(&led, &available))
                .with_context(|| {
                    format!("{err:#}\nCould not restore the previous charging LED settings")
                })?;
            return Err(err);
        }
    }
    Ok(State {
        enabled: Some(next.enabled),
        brightness: (next.enabled && led.join(BRIGHTNESS).try_exists()?).then_some(next.brightness),
    })
}

pub fn restore() -> Result<()> {
    let path = config_path().with_file_name("charging-led.json");
    if !path.try_exists()? && !path.with_file_name("charging-led-off").try_exists()? {
        return Ok(());
    }
    let dir = path.parent().context("missing charging LED config directory")?;
    let lock = File::open(dir)?;
    lock.lock()?;
    let led = sysfs_root().join("rgb:charging");
    let available = triggers(&led)?;
    let saved = Settings::load(&path)?;
    if !available.is_empty() && (!saved.enabled || has_charging_trigger(&available)) {
        saved.apply(&led, &available)?;
    }
    Ok(())
}
