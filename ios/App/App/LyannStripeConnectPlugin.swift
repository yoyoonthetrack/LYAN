import Capacitor
import StripeConnect
import UIKit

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
            self.dismissPresented {
                self.settle(closed: true, message: nil)
                call.resolve()
            }
        }
    }

    public func accountOnboardingDidExit(_ accountOnboarding: AccountOnboardingController) {
        settle(closed: true, message: nil)
    }

    public func accountOnboarding(_ accountOnboarding: AccountOnboardingController, didFailLoadWithError error: Error) {
        settle(closed: false, message: "CONNECT_NATIVE_UNAVAILABLE")
        bridge?.viewController?.dismiss(animated: true)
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
        settled = false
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
        dismissPresented(completion: nil)
    }

    private func expireSecret(_ id: UUID) {
        guard let index = secretRequests.firstIndex(where: { $0.id == id }) else { return }
        secretRequests.remove(at: index).continuation.resume(returning: nil)
        guard secretRequests.isEmpty else { return }
        settle(closed: false, message: "CONNECT_NATIVE_TIMEOUT")
        dismissPresented(completion: nil)
    }

    private func dismissPresented(completion: (() -> Void)?) {
        guard let host = bridge?.viewController, host.presentedViewController != nil else {
            completion?()
            return
        }
        host.dismiss(animated: true, completion: completion)
    }

    private func settle(closed: Bool, message: String?) {
        guard !settled else { return }
        settled = true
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
