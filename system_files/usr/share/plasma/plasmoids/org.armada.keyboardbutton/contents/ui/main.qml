/*
 *    SPDX-FileCopyrightText: 2021 Aleix Pol Gonzalez <aleixpol@kde.org>
 *    SPDX-FileCopyrightText: 2026 Kristen McWilliam <kristen@kde.org>
 *
 *    SPDX-License-Identifier: GPL-2.0-or-later
 */
import QtQuick
import org.kde.kcmutils as KCMUtils
import org.kde.kirigami as Kirigami
import org.kde.plasma.core as PlasmaCore
import org.kde.plasma.plasmoid
import org.kde.plasma.workspace.keyboardlayout as Keyboards

PlasmoidItem {
    id: root

    readonly property var keyboard: Keyboards.KWinVirtualKeyboard
    // In this mode KDE's icon opens settings; it only covers hiding over apps without text input.
    readonly property bool needed: keyboard.available
        && keyboard.mode === Keyboards.KWinVirtualKeyboard.Never
        && (!keyboard.visible || keyboard.activeClientSupportsTextInput)
    // The menu strings must match KDE's catalog to be translated.
    readonly property string kdeCatalog: "plasma_applet_org.kde.plasma.manageinputmethod"

    Plasmoid.icon: keyboard.visible ? "input-keyboard-virtual-hide-symbolic" : "input-keyboard-virtual-show-symbolic"
    Plasmoid.status: needed ? PlasmaCore.Types.ActiveStatus : PlasmaCore.Types.HiddenStatus
    toolTipSubText: keyboard.visible
        ? i18n("Click or tap to hide the on-screen keyboard")
        : i18n("Click or tap to open the on-screen keyboard")

    Plasmoid.onActivated: {
        if (keyboard.visible) {
            keyboard.active = false;
        } else {
            keyboard.forceActivate();
        }
    }

    preferredRepresentation: fullRepresentation
    fullRepresentation: Kirigami.Icon {
        activeFocusOnTab: true
        source: Plasmoid.icon
        active: mouseArea.containsMouse

        Keys.onPressed: event => {
            switch (event.key) {
            case Qt.Key_Space:
            case Qt.Key_Enter:
            case Qt.Key_Return:
            case Qt.Key_Select:
                Plasmoid.activated();
                break;
            }
        }
        Accessible.name: Plasmoid.title
        Accessible.description: root.toolTipSubText
        Accessible.role: Accessible.Button

        MouseArea {
            id: mouseArea
            anchors.fill: parent
            hoverEnabled: true
            onClicked: Plasmoid.activated()
        }
    }

    PlasmaCore.ActionGroup {
        id: modes
    }

    Plasmoid.contextualActions: [
        PlasmaCore.Action {
            text: i18ndc(root.kdeCatalog, "@action:tray context menu", "Disabled")
            icon.name: "edit-none-symbolic"
            actionGroup: modes
            checkable: true
            checked: root.keyboard.mode === Keyboards.KWinVirtualKeyboard.Never
            onTriggered: root.keyboard.mode = Keyboards.KWinVirtualKeyboard.Never
        },
        PlasmaCore.Action {
            text: i18ndc(root.kdeCatalog, "@action:tray context menu", "Touch and Tablet")
            icon.name: "input-touchscreen-symbolic"
            actionGroup: modes
            checkable: true
            checked: root.keyboard.mode === Keyboards.KWinVirtualKeyboard.NonMouseInput
            onTriggered: root.keyboard.mode = Keyboards.KWinVirtualKeyboard.NonMouseInput
        },
        PlasmaCore.Action {
            text: i18ndc(root.kdeCatalog, "@action:tray context menu", "Touch, Tablet, Mouse, and Touchpad")
            icon.name: "input-mouse-symbolic"
            actionGroup: modes
            checkable: true
            checked: root.keyboard.mode === Keyboards.KWinVirtualKeyboard.AnyInput
            onTriggered: root.keyboard.mode = Keyboards.KWinVirtualKeyboard.AnyInput
        },
        PlasmaCore.Action {
            isSeparator: true
        }
    ]

    PlasmaCore.Action {
        id: settingsAction
        text: i18ndc(root.kdeCatalog, "Opens the system settings module", "Configure On-Screen Keyboards…")
        icon.name: "settings-configure"
        onTriggered: KCMUtils.KCMLauncher.openSystemSettings("kcm_virtualkeyboard")
    }

    Component.onCompleted: Plasmoid.setInternalAction("configure", settingsAction)
}
