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
 * keyboard. The HTML input type is unchanged, so characters stay visible.
 * Multiline fields keep their own variation so a message can still use
 * suggestions.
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
        boolean multiline = (type & InputType.TYPE_TEXT_FLAG_MULTI_LINE) != 0;
        boolean collapsed = variation == InputType.TYPE_TEXT_VARIATION_NORMAL
            || variation == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
            || variation == InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS
            || variation == InputType.TYPE_TEXT_VARIATION_WEB_EDIT_TEXT
            || variation == InputType.TYPE_TEXT_VARIATION_PERSON_NAME
            || variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD;
        if (text && !multiline && collapsed) {
            outAttrs.inputType = (type & ~InputType.TYPE_MASK_VARIATION)
                | InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD;
        }
        return connection;
    }
}
