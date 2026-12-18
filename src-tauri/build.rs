fn main() {
    // Listing commands here makes Tauri deny any that capabilities/main.json does not grant.
    let commands = &[
        "status",
        "create_vault",
        "unlock",
        "lock",
        "touch",
        "list_codes",
        "copy_code",
        "add_account",
        "rename_account",
        "delete_account",
        "copy_secret",
        "create_folder",
        "rename_folder",
        "set_folder_collapsed",
        "delete_folder",
        "arrange",
        "get_backup_codes",
        "add_backup_codes",
        "set_backup_code_used",
        "delete_backup_code",
        "copy_backup_code",
        "scan_screen",
        "scan_image",
        "confirm_import",
        "cancel_import",
        "get_settings",
        "set_settings",
        "change_password",
        "export_backup",
        "import_backup",
        "check_update",
        "install_update",
    ];
    let manifest = tauri_build::AppManifest::new().commands(commands);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("tauri build script failed");
}
