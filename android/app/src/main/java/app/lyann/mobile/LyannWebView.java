package app.lyann.mobile;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioManager;
import android.os.Build;
import android.text.InputType;
import android.util.AttributeSet;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.webkit.JavascriptInterface;
import com.getcapacitor.CapacitorWebView;

/**
 * Gboard on this Android image keeps a single-line web field on a collapsed
 * bar and only expands the keyboard for a password variation. Ask for that
 * keyboard, including a message field. The HTML input type is unchanged,
 * so the characters stay visible.
 */
public class LyannWebView extends CapacitorWebView {

    public LyannWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            setAutoHandwritingEnabled(false);
        }
        addJavascriptInterface(new NotificationSoundGate(context), "LyannAndroidAudio");
    }

    /**
     * The open app plays the same chime as the web. This gate keeps that
     * playback behind the ringer, Do Not Disturb, and the LYANN channel.
     */
    private static final class NotificationSoundGate {
        private final Context context;

        NotificationSoundGate(Context context) {
            this.context = context.getApplicationContext();
        }

        @JavascriptInterface
        public boolean notificationSoundAllowed() {
            AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (audio == null || audio.getRingerMode() != AudioManager.RINGER_MODE_NORMAL) return false;
            NotificationManager notifications = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (notifications == null) return true;
            if (!notifications.areNotificationsEnabled()) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                && notifications.getCurrentInterruptionFilter() != NotificationManager.INTERRUPTION_FILTER_ALL) {
                return false;
            }
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
            NotificationChannel channel = notifications.getNotificationChannel("lyann_chime");
            if (channel == null) return true;
            return channel.getImportance() >= NotificationManager.IMPORTANCE_DEFAULT && channel.getSound() != null;
        }
    }

    @Override
    public InputConnection onCreateInputConnection(EditorInfo outAttrs) {
        InputConnection connection = super.onCreateInputConnection(outAttrs);
        if (outAttrs == null) return connection;
        int type = outAttrs.inputType;
        int variation = type & InputType.TYPE_MASK_VARIATION;
        boolean text = (type & InputType.TYPE_MASK_CLASS) == InputType.TYPE_CLASS_TEXT;
        boolean collapsed = variation == InputType.TYPE_TEXT_VARIATION_NORMAL
            || variation == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
            || variation == InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS
            || variation == InputType.TYPE_TEXT_VARIATION_WEB_EDIT_TEXT
            || variation == InputType.TYPE_TEXT_VARIATION_PERSON_NAME
            || variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD;
        if (text && collapsed) {
            outAttrs.inputType = (type & ~InputType.TYPE_MASK_VARIATION)
                | InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD;
        }
        return connection;
    }
}
