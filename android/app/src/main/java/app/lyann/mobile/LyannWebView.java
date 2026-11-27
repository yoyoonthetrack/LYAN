package app.lyann.mobile;

import android.content.Context;
import android.os.Build;
import android.text.InputType;
import android.util.AttributeSet;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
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
