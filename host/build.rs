// Embeds the app icon (resource 1, also used by the window and tray), the manifest and version info.
fn main() {
    println!("cargo:rerun-if-changed=../assets/Homeroom.ico");
    println!("cargo:rerun-if-changed=app.manifest");
    println!("cargo:rerun-if-changed=../Homeroom/dist/desktop");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let mut res = winresource::WindowsResource::new();
    res.set_icon("../assets/Homeroom.ico")
        .set_manifest_file("app.manifest")
        .set("ProductName", "Homeroom Lite")
        .set("FileDescription", "Homeroom Lite")
        .set("CompanyName", "Homeroom")
        .set("LegalCopyright", "Grade 9 Orosa");
    res.compile().expect("Embedding the icon and manifest failed");
}
