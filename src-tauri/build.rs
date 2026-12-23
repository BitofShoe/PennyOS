fn main() {
    // Penny's page is served by her own local server, which counts as a remote page
    // here. It may only use the commands named in this list and in capabilities/.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "shell_info",
            "shell_set",
            "shell_notify",
            "shell_busy",
            "mini_show",
            "mini_hide",
            "mini_drag",
            "main_show",
        ])),
    )
    .expect("failed to run the Tauri build script")
}
