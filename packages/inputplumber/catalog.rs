use evdev::{
    AbsInfo, AbsoluteAxisCode, AttributeSet, BusType, EventType, FFEffectCode, InputEvent,
    InputId, KeyCode, RelativeAxisCode, UinputAbsSetup,
};
use inputplumber::input::{
    capability::*, event::evdev::EvdevEvent, target::{InputError, TargetDeviceTypeId},
};
use std::collections::{BTreeMap, BTreeSet, HashMap};

include!(concat!(env!("OUT_DIR"), "/drivers.rs"));

fn event_codes(cap: &Capability) -> impl Iterator<Item = (&'static str, u16)> {
    let field = match event_type_from_capability(cap.clone()) {
        Some(EventType::KEY) => Some("KEY"),
        Some(EventType::ABSOLUTE) => Some("ABS"),
        _ => None,
    };
    event_codes_from_capability(cap.clone()).into_iter().filter_map(move |code| Some((field?, code)))
}

fn main() {
    let mut targets = BTreeMap::new();
    let mut raw = BTreeMap::<String, BTreeSet<String>>::new();
    for kind in TargetDeviceTypeId::supported_types() {
        let id = kind.as_str();
        if !kind.is_gamepad() { continue; }
        let caps = capabilities(id);
        if caps.is_empty() { continue; }
        let mut outputs = BTreeSet::new();
        for cap in caps {
            if !matches!(cap, Capability::Gamepad(_)) {
                continue;
            }
            let name = cap.to_capability_string();
            for (field, code) in event_codes(&cap) {
                raw.entry(format!("{field}:{code}")).or_default().insert(name.clone());
            }
            outputs.insert(name);
        }
        assert!(!outputs.is_empty());
        targets.insert(id.to_owned(), outputs);
    }
    // Physical inputs can have additional codes with no corresponding virtual output.
    for (field, kind) in [("KEY", EventType::KEY), ("ABS", EventType::ABSOLUTE)] {
        for code in 0..=u16::MAX {
            let event = EvdevEvent::from(InputEvent::new(kind.0, code, 0));
            let cap = event.as_capability();
            if matches!(cap, Capability::Gamepad(_)) {
                raw.entry(format!("{field}:{code}")).or_default().insert(cap.to_capability_string());
            }
        }
    }
    assert!(!targets.is_empty() && !raw.is_empty());
    println!("{}", serde_json::json!({"targets": targets, "raw": raw}));
}
