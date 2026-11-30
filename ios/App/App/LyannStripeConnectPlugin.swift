import AuthenticationServices
import Capacitor
import ObjectiveC
import StripeConnect
import UIKit
import WebKit

@objc(LyannStripeConnectPlugin)
public class LyannStripeConnectPlugin: CAPPlugin, CAPBridgedPlugin, AccountOnboardingControllerDelegate {
    public let identifier = "LyannStripeConnectPlugin"
    public let jsName = "LyannStripeConnect"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "present", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "provideClientSecret", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise)
    ]

    private struct SecretRequest {
        let id: UUID
        let continuation: CheckedContinuation<String?, Never>
    }

    private var manager: EmbeddedComponentManager?
    private var managerKey = ""
    private var controller: AccountOnboardingController?
    private var presentCall: CAPPluginCall?
    private var pendingSecret: String?
    private var secretRequests: [SecretRequest] = []
    private var settled = false
    private var loadWatch: Timer?
    private var probing = false
    private var stuckTicks = 0
    private var authObserver: NSObjectProtocol?

    @objc func present(_ call: CAPPluginCall) {
        let key = call.getString("publishableKey") ?? ""
        let secret = call.getString("clientSecret") ?? ""
        guard key.hasPrefix("pk_test_"), !key.hasPrefix("pk_live_"), !secret.isEmpty else {
            call.reject("Stripe test indisponible.", "STRIPE_TEST_REQUIRED")
            return
        }
        DispatchQueue.main.async {
            self.presentOnMain(call, key: key, secret: secret)
        }
    }

    @objc func provideClientSecret(_ call: CAPPluginCall) {
        let secret = call.getString("clientSecret") ?? ""
        DispatchQueue.main.async {
            self.deliverSecret(secret.isEmpty ? nil : secret)
            call.resolve()
        }
    }

    @objc func finish(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.closeOnboarding()
            call.resolve()
        }
    }

    public func accountOnboardingDidExit(_ accountOnboarding: AccountOnboardingController) {
        NSLog("LYANNConnect didExit")
        closeOnboarding()
    }

    public func accountOnboarding(_ accountOnboarding: AccountOnboardingController, didFailLoadWithError error: Error) {
        settle(closed: false, message: "CONNECT_NATIVE_UNAVAILABLE")
        stripeNavigation()?.dismiss(animated: true)
    }

    private func presentOnMain(_ call: CAPPluginCall, key: String, secret: String) {
        guard presentCall == nil else {
            call.reject("Le formulaire est déjà ouvert.", "CONNECT_ALREADY_OPEN")
            return
        }
        guard let host = bridge?.viewController else {
            call.reject("Formulaire indisponible.", "CONNECT_NATIVE_UNAVAILABLE")
            return
        }
        AuthSheetHook.install()
        observeAuthSheet()
        settled = false
        stuckTicks = 0
        presentCall = call
        pendingSecret = secret
        secretRequests = []
        STPAPIClient.shared.publishableKey = key
        if manager == nil || managerKey != key {
            managerKey = key
            manager = EmbeddedComponentManager(
                appearance: Self.lyannAppearance(),
                fetchClientSecret: { [weak self] in
                    await self?.nextSecret()
                }
            )
        }
        var options = AccountCollectionOptions()
        options.fields = .currentlyDue
        options.futureRequirements = .omit
        let next = manager?.createAccountOnboardingController(
            fullTermsOfServiceUrl: URL(string: "https://lyann.app/legal.html"),
            privacyPolicyUrl: URL(string: "https://lyann.app/confidentialite.html"),
            collectionOptions: options
        )
        guard let next else {
            settle(closed: false, message: "CONNECT_NATIVE_UNAVAILABLE")
            return
        }
        next.delegate = self
        next.title = "Configurer mes gains"
        controller = next
        next.present(from: host)
        loadWatch?.invalidate()
        loadWatch = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            self?.checkStuckLoader()
        }
    }

    private func nextSecret() async -> String? {
        let id = UUID()
        return await withCheckedContinuation { continuation in
            DispatchQueue.main.async {
                if let pending = self.pendingSecret, self.secretRequests.isEmpty {
                    self.pendingSecret = nil
                    continuation.resume(returning: pending)
                    return
                }
                self.secretRequests.append(SecretRequest(id: id, continuation: continuation))
                self.notifyListeners("secretRequested", data: [:])
                DispatchQueue.main.asyncAfter(deadline: .now() + 20) {
                    self.expireSecret(id)
                }
            }
        }
    }

    private func deliverSecret(_ secret: String?) {
        guard !secretRequests.isEmpty else {
            if secret != nil { pendingSecret = secret }
            return
        }
        secretRequests.removeFirst().continuation.resume(returning: secret)
        guard secret == nil, secretRequests.isEmpty else { return }
        settle(closed: false, message: "CONNECT_NATIVE_TIMEOUT")
        stripeNavigation()?.dismiss(animated: true)
    }

    private func expireSecret(_ id: UUID) {
        guard let index = secretRequests.firstIndex(where: { $0.id == id }) else { return }
        secretRequests.remove(at: index).continuation.resume(returning: nil)
        guard secretRequests.isEmpty else { return }
        settle(closed: false, message: "CONNECT_NATIVE_TIMEOUT")
        stripeNavigation()?.dismiss(animated: true)
    }

    private func observeAuthSheet() {
        guard authObserver == nil else { return }
        authObserver = NotificationCenter.default.addObserver(
            forName: AuthSheetHook.ended,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self, !self.settled, self.stripeNavigation() != nil else { return }
            NSLog("LYANNConnect auth sheet ended")
            self.closeOnboarding()
        }
    }

    private func closeOnboarding() {
        let nav = stripeNavigation()
        NSLog("LYANNConnect close nav=%@", nav == nil ? "absent" : "present")
        settle(closed: true, message: nil)
        nav?.dismiss(animated: true)
    }

    private func checkStuckLoader() {
        guard !settled, !probing, AuthSheetHook.depth == 0, let web = stripeWebView() else { return }
        guard web.window?.isKeyWindow == true, UIApplication.shared.applicationState == .active else {
            stuckTicks = 0
            return
        }
        probing = true
        web.evaluateJavaScript(Self.loaderProbe) { [weak self] value, _ in
            guard let self else { return }
            self.probing = false
            guard !self.settled, AuthSheetHook.depth == 0 else { return }
            let state = Self.loaderState(value)
            guard state.loading else {
                self.stuckTicks = 0
                return
            }
            self.stuckTicks += 1
            NSLog("LYANNConnect loader ticks=%d", self.stuckTicks)
            if self.stuckTicks >= 8 {
                self.closeOnboarding()
            }
        }
    }

    private func stripeNavigation() -> UINavigationController? {
        var roots: [UIViewController] = []
        if let host = bridge?.viewController { roots.append(host) }
        for scene in UIApplication.shared.connectedScenes {
            guard let windowScene = scene as? UIWindowScene else { continue }
            for window in windowScene.windows {
                if let root = window.rootViewController { roots.append(root) }
            }
        }
        var seen = Set<ObjectIdentifier>()
        var queue = roots
        while !queue.isEmpty {
            let viewController = queue.removeFirst()
            let identifier = ObjectIdentifier(viewController)
            if seen.contains(identifier) { continue }
            seen.insert(identifier)
            if let nav = viewController as? UINavigationController, Self.isGainsScreen(nav) {
                return nav
            }
            if let presented = viewController.presentedViewController { queue.append(presented) }
            queue.append(contentsOf: viewController.children)
        }
        return nil
    }

    private func stripeWebView() -> WKWebView? {
        guard let nav = stripeNavigation() else { return nil }
        return Self.findWebView(in: nav.view)
    }

    private static func isGainsScreen(_ nav: UINavigationController) -> Bool {
        nav.viewControllers.contains { viewController in
            viewController.navigationItem.title == "Configurer mes gains" || viewController.title == "Configurer mes gains"
        }
    }

    private static func findWebView(in view: UIView) -> WKWebView? {
        if let web = view as? WKWebView { return web }
        for child in view.subviews {
            if let found = findWebView(in: child) { return found }
        }
        return nil
    }

    private static func loaderState(_ value: Any?) -> (loading: Bool, form: Bool) {
        guard let raw = value as? String, let data = raw.data(using: .utf8),
              let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return (false, false)
        }
        return (body["loading"] as? Bool == true, body["form"] as? Bool == true)
    }

    private static let loaderProbe = """
    (() => {
      const out = { loading: false, form: false };
      const visit = (root) => {
        if (!root || !root.querySelectorAll) return;
        const list = root.querySelectorAll('*');
        for (let i = 0; i < list.length; i += 1) {
          const el = list[i];
          const tag = (el.tagName || '').toLowerCase();
          const role = el.getAttribute && el.getAttribute('role');
          if (tag === 'input' || tag === 'select' || tag === 'textarea') out.form = true;
          if (tag === 'button' || role === 'button') {
            const text = (el.innerText || '').trim();
            const busy = el.getAttribute('aria-busy') === 'true';
            const progress = el.querySelector && el.querySelector('[role="progressbar"], [class*="Spinner"], [class*="spinner"]');
            if (text && !busy && !progress) out.form = true;
            if (busy || progress) out.loading = true;
          }
          if (el.shadowRoot) visit(el.shadowRoot);
        }
      };
      visit(document);
      return JSON.stringify(out);
    })()
    """

    private func settle(closed: Bool, message: String?) {
        guard !settled else { return }
        settled = true
        loadWatch?.invalidate()
        loadWatch = nil
        probing = false
        stuckTicks = 0
        let call = presentCall
        presentCall = nil
        controller = nil
        if let message {
            call?.reject(message, message)
        } else {
            call?.resolve(["closed": closed])
        }
    }

    private static func lyannColor(_ red: CGFloat, _ green: CGFloat, _ blue: CGFloat) -> UIColor {
        UIColor(red: red / 255, green: green / 255, blue: blue / 255, alpha: 1)
    }

    private static func lyannAppearance() -> EmbeddedComponentManager.Appearance {
        var appearance = EmbeddedComponentManager.Appearance()
        let primary = lyannColor(74, 124, 89)
        let ink = lyannColor(36, 51, 41)
        let leaf = lyannColor(45, 90, 57)
        appearance.colors.primary = primary
        appearance.colors.background = lyannColor(253, 252, 249)
        appearance.colors.text = ink
        appearance.colors.secondaryText = lyannColor(92, 110, 98)
        appearance.colors.border = lyannColor(224, 210, 192)
        appearance.colors.formBackground = .white
        appearance.colors.actionPrimaryText = leaf
        appearance.buttonPrimary.colorBackground = primary
        appearance.buttonPrimary.colorBorder = primary
        appearance.buttonPrimary.colorText = .white
        appearance.buttonSecondary.colorBackground = .white
        appearance.buttonSecondary.colorBorder = leaf
        appearance.buttonSecondary.colorText = leaf
        appearance.cornerRadius.base = 18
        appearance.cornerRadius.form = 18
        appearance.cornerRadius.button = 18
        return appearance
    }
}

private enum AuthSheetHook {
    static var installed = false
    static var depth = 0
    static let ended = Notification.Name("LyannConnectAuthSheetEnded")

    static func install() {
        guard !installed else { return }
        installed = true
        swizzleStart()
        swizzleInit()
    }

    private static func swizzleStart() {
        let selector = #selector(ASWebAuthenticationSession.start)
        guard let method = class_getInstanceMethod(ASWebAuthenticationSession.self, selector) else {
            NSLog("LYANNConnect auth start hook missing")
            return
        }
        let original = method_getImplementation(method)
        let block: @convention(block) (AnyObject) -> Bool = { session in
            depth += 1
            typealias Start = @convention(c) (AnyObject, Selector) -> Bool
            let started = unsafeBitCast(original, to: Start.self)(session, selector)
            if !started { depth = max(0, depth - 1) }
            NSLog("LYANNConnect auth start ok=%d depth=%d", started ? 1 : 0, depth)
            return started
        }
        method_setImplementation(method, imp_implementationWithBlock(block))
    }

    private static func swizzleInit() {
        let selector = NSSelectorFromString("initWithURL:callbackURLScheme:completionHandler:")
        guard let method = class_getInstanceMethod(ASWebAuthenticationSession.self, selector) else {
            NSLog("LYANNConnect auth init hook missing")
            return
        }
        let original = method_getImplementation(method)
        let block: @convention(block) (AnyObject, URL, NSString?, @escaping (URL?, Error?) -> Void) -> AnyObject = { session, url, scheme, completion in
            let wrapped: (URL?, Error?) -> Void = { returnURL, error in
                completion(returnURL, error)
                DispatchQueue.main.async {
                    depth = max(0, depth - 1)
                    NSLog("LYANNConnect auth completion depth=%d", depth)
                    NotificationCenter.default.post(name: ended, object: nil)
                }
            }
            typealias Init = @convention(c) (AnyObject, Selector, URL, NSString?, @escaping (URL?, Error?) -> Void) -> AnyObject
            return unsafeBitCast(original, to: Init.self)(session, selector, url, scheme, wrapped)
        }
        method_setImplementation(method, imp_implementationWithBlock(block))
    }
}
