-- Retroid Pocket Duo: Visionox VTDR6130 on top, Ilitek IL97680A below. Neither
-- exposes an EDID, so GAMESCOPE_INTERNAL_DEVICE_ID identifies them. Colorimetry
-- is measured on one unit with an i1 Display Pro; the HDR values are nominal.
-- The white points are not the measured 0.3064, 0.3092 and 0.3077, 0.3127. White
-- measured as D65 looks yellow-green on these OLEDs, so they are shifted to make
-- D65 come out at 0.3067, 0.3182 on both.
gamescope.config.known_displays.armada_retroid_duo_top_oled = {
    pretty_name = "Retroid Pocket Duo top OLED",
    colorimetry = {
        r = { x = 0.6808, y = 0.3192 },
        g = { x = 0.2488, y = 0.7096 },
        b = { x = 0.1408, y = 0.0428 },
        w = { x = 0.3126, y = 0.3201 },
    },
    hdr = {
        supported = true,
        eotf = gamescope.eotf.gamma22,
        max_content_light_level = 750,
        max_frame_average_luminance = 375,
        min_content_light_level = 0,
    },
    matches = function(display)
        -- The top gamescope also looks up the bottom connector before leasing it.
        if display.device_id == "retroid-pocket-duo" and display.connector == "DSI-1"
            and display.internal and not display.has_edid then
            return 6000
        end
        return -1
    end,
}

gamescope.config.known_displays.armada_retroid_duo_bottom_oled = {
    pretty_name = "Retroid Pocket Duo bottom OLED",
    colorimetry = {
        r = { x = 0.6800, y = 0.3200 },
        g = { x = 0.2478, y = 0.7072 },
        b = { x = 0.1425, y = 0.0409 },
        w = { x = 0.3139, y = 0.3236 },
    },
    matches = function(display)
        if display.device_id == "retroid-pocket-duo-bottom"
            and display.internal and not display.has_edid then
            return 6000
        end
        return -1
    end,
}
