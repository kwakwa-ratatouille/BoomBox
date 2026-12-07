// Boombox pour Mac : vraie appli (fenêtre, Dock, menu) qui affiche l'interface servie par le serveur local
// (http://localhost:8787) dans une vue WebKit, comme l'appli iPhone. Le serveur est démarré par
// Contents/Resources/boombox-server.sh (copie des fichiers, Node surveillé) et continue en fond quand la fenêtre est
// fermée ou l'appli quittée (le téléphone peut lire par le Mac), comme sur Windows ; Paramètres → « Quitter Boombox »
// l'arrête. « Boombox --serveur » (démarrage avec le Mac, mise à jour) : seulement le serveur, sans fenêtre.
import Cocoa
import WebKit

let URL_APP = URL(string: "http://localhost:8787")!
let script = Bundle.main.resourceURL!.appendingPathComponent("boombox-server.sh").path

func startServer(wait: Bool) {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/bin/bash")
  p.arguments = [script, "--serveur"]
  try? p.run()
  if wait { p.waitUntilExit() }
}

if CommandLine.arguments.contains("--serveur") {
  startServer(wait: true)
  exit(0)
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  var window: NSWindow!
  var web: WKWebView!
  var loading: NSTextField!

  func applicationDidFinishLaunching(_ n: Notification) {
    buildMenu()
    let conf = WKWebViewConfiguration()
    conf.mediaTypesRequiringUserActionForPlayback = []
    conf.websiteDataStore = .default()
    if #available(macOS 12.3, *) { conf.preferences.isElementFullscreenEnabled = true }
    web = WKWebView(frame: .zero, configuration: conf)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = false
    web.setValue(false, forKey: "drawsBackground")
    if #available(macOS 13.3, *) { web.isInspectable = true }

    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
                      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                      backing: .buffered, defer: false)
    window.title = "Boombox"
    window.titlebarAppearsTransparent = true
    window.backgroundColor = NSColor(calibratedWhite: 0.07, alpha: 1)
    window.minSize = NSSize(width: 760, height: 520)
    window.isReleasedWhenClosed = false
    window.contentView = web
    window.center()
    window.setFrameAutosaveName("BoomboxMain")

    loading = NSTextField(labelWithString: "Démarrage de Boombox…")
    loading.textColor = .secondaryLabelColor
    loading.font = .systemFont(ofSize: 15)
    loading.translatesAutoresizingMaskIntoConstraints = false
    web.addSubview(loading)
    loading.centerXAnchor.constraint(equalTo: web.centerXAnchor).isActive = true
    loading.centerYAnchor.constraint(equalTo: web.centerYAnchor).isActive = true

    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)

    DispatchQueue.global().async {
      startServer(wait: true)
      DispatchQueue.main.async { self.web.load(URLRequest(url: URL_APP)) }
    }
  }

  // Fenêtre fermée : l'appli reste ouverte (clic sur l'icône du Dock pour la rouvrir), comme Musique
  func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows: Bool) -> Bool {
    if !hasVisibleWindows { window.makeKeyAndOrderFront(nil) }
    return true
  }

  func buildMenu() {
    let main = NSMenu()
    let appItem = NSMenuItem(); main.addItem(appItem)
    let app = NSMenu()
    app.addItem(withTitle: "À propos de Boombox", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    app.addItem(.separator())
    app.addItem(withTitle: "Recharger", action: #selector(reload), keyEquivalent: "r")
    app.addItem(.separator())
    app.addItem(withTitle: "Masquer Boombox", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    app.addItem(withTitle: "Quitter Boombox", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    appItem.submenu = app
    // Édition : copier / coller / tout sélectionner dans les champs (sans ce menu, cmd+C / cmd+V ne marchent pas)
    let editItem = NSMenuItem(); main.addItem(editItem)
    let edit = NSMenu(title: "Édition")
    edit.addItem(withTitle: "Annuler", action: Selector(("undo:")), keyEquivalent: "z")
    edit.addItem(withTitle: "Rétablir", action: Selector(("redo:")), keyEquivalent: "Z")
    edit.addItem(.separator())
    edit.addItem(withTitle: "Couper", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "Copier", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "Coller", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "Tout sélectionner", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editItem.submenu = edit
    let winItem = NSMenuItem(); main.addItem(winItem)
    let win = NSMenu(title: "Fenêtre")
    win.addItem(withTitle: "Réduire", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    win.addItem(withTitle: "Fermer", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    win.addItem(withTitle: "Plein écran", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
    winItem.submenu = win
    NSApp.mainMenu = main
    NSApp.windowsMenu = win
  }

  @objc func reload() { web.reload() }

  // ---------- Navigation ----------
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) { loading.isHidden = true }
  func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
    loading.stringValue = "Le serveur Boombox ne répond pas. Nouvel essai…"
    loading.isHidden = false
    DispatchQueue.global().async {
      startServer(wait: true)
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) { w.load(URLRequest(url: URL_APP)) }
    }
  }

  // Liens externes (GitHub, connexion Google…) : navigateur par défaut ; Boombox reste dans la fenêtre
  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if #available(macOS 11.3, *), a.shouldPerformDownload { return decisionHandler(.download) }
    if let u = a.request.url, let h = u.host, !["localhost", "127.0.0.1"].contains(h), a.targetFrame?.isMainFrame ?? true {
      NSWorkspace.shared.open(u)
      return decisionHandler(.cancel)
    }
    decisionHandler(.allow)
  }

  func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    if #available(macOS 11.3, *), !r.canShowMIMEType { return decisionHandler(.download) }
    decisionHandler(.allow)
  }

  // window.open / target=_blank
  func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
    if let u = a.request.url, u.scheme != "about" { NSWorkspace.shared.open(u) }
    return nil
  }

  // ---------- Fenêtres de dialogue ----------
  func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK")
    a.beginSheetModal(for: window) { _ in completionHandler() }
  }
  func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Annuler")
    a.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
  }
  func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt p: String, defaultText d: String?, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
    let a = NSAlert(); a.messageText = p; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Annuler")
    let t = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24)); t.stringValue = d ?? ""
    a.accessoryView = t
    a.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn ? t.stringValue : nil) }
  }

  // <input type="file"> : imports CSV / zip, images du chat, photo de profil
  func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let o = NSOpenPanel()
    o.allowsMultipleSelection = p.allowsMultipleSelection
    o.canChooseDirectories = p.allowsDirectories
    o.canChooseFiles = true
    o.beginSheetModal(for: window) { completionHandler($0 == .OK ? o.urls : nil) }
  }

  // Webcam (photo dans les conversations) et micro (commande vocale)
  @available(macOS 12.0, *)
  func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(["localhost", "127.0.0.1"].contains(o.host) ? .grant : .prompt)
  }

  // ---------- Téléchargements (exports, fichiers) : dans Téléchargements ----------
  @available(macOS 11.3, *)
  func webView(_ w: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
  @available(macOS 11.3, *)
  func webView(_ w: WKWebView, navigationResponse r: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
  @available(macOS 11.3, *)
  func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String, completionHandler: @escaping (URL?) -> Void) {
    let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
    var dest = dir.appendingPathComponent(name)
    var i = 1
    while FileManager.default.fileExists(atPath: dest.path) {
      let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
      dest = dir.appendingPathComponent("\(base) (\(i))" + (ext.isEmpty ? "" : ".\(ext)")); i += 1
    }
    completionHandler(dest)
  }
  @available(macOS 11.3, *)
  func downloadDidFinish(_ d: WKDownload) {}
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
