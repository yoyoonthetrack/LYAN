package app.lyann.mobile;

import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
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
    private static final class SecretWait {
        final int id;
        final FetchClientSecretTask.ResultCallback callback;

        SecretWait(int id, FetchClientSecretTask.ResultCallback callback) {
            this.id = id;
            this.callback = callback;
        }
    }

    private final Object secretLock = new Object();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final java.util.ArrayList<SecretWait> waits = new java.util.ArrayList<>();
    private EmbeddedComponentManager manager;
    private String managerKey = "";
    private AccountOnboardingController controller;
    private PluginCall presentCall;
    private String pendingSecret;
    private int nextWaitId;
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

    @PluginMethod
    public void finish(PluginCall call) {
        FragmentActivity activity = activity();
        if (activity == null) {
            settle(true, null);
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            if (controller != null) controller.dismiss();
            else settle(true, null);
            call.resolve();
        });
    }

    private void presentOnMain(PluginCall call, FragmentActivity activity, String key, String secret) {
        if (presentCall != null) {
            call.reject("Le formulaire est déjà ouvert.", "CONNECT_ALREADY_OPEN");
            return;
        }
        settled = false;
        presentCall = call;
        java.util.ArrayList<SecretWait> abandoned;
        synchronized (secretLock) {
            pendingSecret = secret;
            abandoned = new java.util.ArrayList<>(waits);
            waits.clear();
        }
        for (SecretWait wait : abandoned) wait.callback.onResult(null);
        if (manager == null || !key.equals(managerKey)) {
            managerKey = key;
            manager = new EmbeddedComponentManager(key, new FetchClientSecretTask() {
                @Override
                public void fetchClientSecret(ResultCallback callback) {
                    supply(callback);
                }
            }, lyannAppearance());
        }
        AccountOnboardingController next = manager.createAccountOnboardingController(activity, "Configurer mes gains");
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
        int id;
        synchronized (secretLock) {
            if (pendingSecret != null && waits.isEmpty()) {
                String ready = pendingSecret;
                pendingSecret = null;
                callback.onResult(ready);
                return;
            }
            id = ++nextWaitId;
            waits.add(new SecretWait(id, callback));
        }
        notifyListeners("secretRequested", new JSObject());
        mainHandler.postDelayed(() -> expireSecret(id), 20000);
    }

    private void expireSecret(int id) {
        FetchClientSecretTask.ResultCallback callback = null;
        boolean empty = false;
        synchronized (secretLock) {
            for (int index = 0; index < waits.size(); index++) {
                if (waits.get(index).id == id) {
                    callback = waits.remove(index).callback;
                    empty = waits.isEmpty();
                    break;
                }
            }
        }
        if (callback == null) return;
        callback.onResult(null);
        if (!empty) return;
        settle(false, "CONNECT_NATIVE_TIMEOUT");
        if (controller != null) controller.dismiss();
    }

    private void deliver(String secret) {
        FetchClientSecretTask.ResultCallback callback;
        synchronized (secretLock) {
            if (waits.isEmpty()) {
                if (secret != null) pendingSecret = secret;
                return;
            }
            callback = waits.remove(0).callback;
        }
        if (callback != null) callback.onResult(secret);
        if (secret != null || callback == null) return;
        settle(false, "CONNECT_NATIVE_TIMEOUT");
        if (controller != null) controller.dismiss();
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
