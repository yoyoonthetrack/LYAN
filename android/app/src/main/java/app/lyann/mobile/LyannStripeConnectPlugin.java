package app.lyann.mobile;

import android.graphics.Color;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.stripe.android.connect.AccountOnboardingController;
import com.stripe.android.connect.AccountOnboardingListener;
import com.stripe.android.connect.EmbeddedComponentManager;
import com.stripe.android.connect.FetchClientSecretTask;
import com.stripe.android.connect.appearance.Action;
import com.stripe.android.connect.appearance.Appearance;
import com.stripe.android.connect.appearance.Button;
import com.stripe.android.connect.appearance.Colors;
import com.stripe.android.connect.appearance.CornerRadius;
import com.stripe.android.connect.appearance.Form;

@CapacitorPlugin(name = "LyannStripeConnect")
public class LyannStripeConnectPlugin extends Plugin {
    private static final int PRIMARY = Color.parseColor("#4A7C59");
    private static final int LEAF = Color.parseColor("#2D5A39");
    private final Object secretLock = new Object();
    private EmbeddedComponentManager manager;
    private String managerKey = "";
    private AccountOnboardingController controller;
    private PluginCall presentCall;
    private String pendingSecret;
    private FetchClientSecretTask.ResultCallback waiting;
    private boolean settled;

    @PluginMethod
    public void present(PluginCall call) {
        String key = call.getString("publishableKey", "");
        String secret = call.getString("clientSecret", "");
        if (key == null || !key.startsWith("pk_test_") || key.startsWith("pk_live_") || secret == null || secret.isEmpty()) {
            call.reject("Stripe test indisponible.", "STRIPE_TEST_REQUIRED");
            return;
        }
        FragmentActivity activity = activity();
        if (activity == null) {
            call.reject("Formulaire indisponible.", "CONNECT_NATIVE_UNAVAILABLE");
            return;
        }
        activity.runOnUiThread(() -> presentOnMain(call, activity, key, secret));
    }

    @PluginMethod
    public void provideClientSecret(PluginCall call) {
        String secret = call.getString("clientSecret", "");
        deliver(secret == null || secret.isEmpty() ? null : secret);
        call.resolve();
    }

    private void presentOnMain(PluginCall call, FragmentActivity activity, String key, String secret) {
        if (presentCall != null) {
            call.reject("Le formulaire est déjà ouvert.", "CONNECT_ALREADY_OPEN");
            return;
        }
        settled = false;
        presentCall = call;
        synchronized (secretLock) {
            pendingSecret = secret;
            waiting = null;
        }
        if (manager == null || !key.equals(managerKey)) {
            managerKey = key;
            manager = new EmbeddedComponentManager(key, new FetchClientSecretTask() {
                @Override
                public void fetchClientSecret(ResultCallback callback) {
                    supply(callback);
                }
            }, lyannAppearance());
        }
        AccountOnboardingController next = manager.createAccountOnboardingController(activity, "Compte de versement");
        next.setListener(new AccountOnboardingListener() {
            @Override
            public void onLoaderStart() {}

            @Override
            public void onLoadError(Throwable error) {
                settle(false, "CONNECT_NATIVE_UNAVAILABLE");
                next.dismiss();
            }

            @Override
            public void onExit() {
                settle(true, null);
            }
        });
        next.setOnDismissListener(() -> settle(true, null));
        controller = next;
        next.show();
    }

    private void supply(FetchClientSecretTask.ResultCallback callback) {
        String ready;
        synchronized (secretLock) {
            ready = pendingSecret;
            pendingSecret = null;
            if (ready == null) waiting = callback;
        }
        if (ready != null) {
            callback.onResult(ready);
            return;
        }
        notifyListeners("secretRequested", new JSObject());
        FragmentActivity activity = activity();
        if (activity != null) {
            activity.getWindow().getDecorView().postDelayed(() -> {
                FetchClientSecretTask.ResultCallback late;
                synchronized (secretLock) {
                    late = waiting == callback ? waiting : null;
                    if (late != null) waiting = null;
                }
                if (late != null) late.onResult(null);
            }, 20000);
        }
    }

    private void deliver(String secret) {
        FetchClientSecretTask.ResultCallback callback;
        synchronized (secretLock) {
            callback = waiting;
            waiting = null;
            if (callback == null) pendingSecret = secret;
        }
        if (callback != null) callback.onResult(secret);
    }

    private void settle(boolean closed, String message) {
        if (settled) return;
        settled = true;
        PluginCall call = presentCall;
        presentCall = null;
        controller = null;
        if (call == null) return;
        if (message != null) call.reject(message, message);
        else {
            JSObject result = new JSObject();
            result.put("closed", closed);
            call.resolve(result);
        }
    }

    private FragmentActivity activity() {
        if (getActivity() instanceof FragmentActivity) return (FragmentActivity) getActivity();
        return null;
    }

    private static Appearance lyannAppearance() {
        return new Appearance.Builder()
            .colors(new Colors.Builder()
                .primary(PRIMARY)
                .background(Color.parseColor("#FDFCF9"))
                .text(Color.parseColor("#243329"))
                .secondaryText(Color.parseColor("#5C6E62"))
                .border(Color.parseColor("#E0D2C0"))
                .build())
            .form(new Form.Builder()
                .colorBackground(Color.WHITE)
                .accent(PRIMARY)
                .build())
            .buttonPrimary(new Button(PRIMARY, PRIMARY, Color.WHITE))
            .buttonSecondary(new Button(Color.WHITE, LEAF, LEAF))
            .actionPrimaryText(new Action.Builder().colorText(LEAF).build())
            .cornerRadius(new CornerRadius.Builder().base(18f).form(18f).button(18f).build())
            .build();
    }
}
