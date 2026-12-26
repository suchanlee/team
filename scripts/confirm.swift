import AppKit
let data = FileHandle.standardInput.readDataToEndOfFile()
guard let message = String(data: data, encoding: .utf8), !message.isEmpty else { exit(1) }
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let alert = NSAlert()
alert.messageText = "Confirm local team action"
alert.informativeText = message
alert.addButton(withTitle: "Cancel")
alert.addButton(withTitle: "Confirm")
app.activate(ignoringOtherApps: true)
exit(alert.runModal() == .alertSecondButtonReturn ? 0 : 1)
