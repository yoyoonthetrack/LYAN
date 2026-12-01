package app.lyann.mobile;

import android.content.Context;
import android.content.pm.ActivityInfo;
import android.util.AttributeSet;
import android.view.LayoutInflater;
import android.view.View;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.getcapacitor.BridgeActivity;
import com.stripe.android.connect.EmbeddedComponentManager;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(android.os.Bundle savedInstanceState) {
        // Smartphones in portrait only, like the iPhone (Info.plist). Tablets (600 dp and more) keep every orientation.
        if (getResources().getConfiguration().smallestScreenWidthDp < 600) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        }
        registerPlugin(LyannStripeConnectPlugin.class);
        LayoutInflater inflater = getLayoutInflater();
        inflater.setFactory2(new LayoutInflater.Factory2() {
            @Nullable
            @Override
            public View onCreateView(@Nullable View parent, @NonNull String name, @NonNull Context context, @NonNull AttributeSet attrs) {
                if ("com.getcapacitor.CapacitorWebView".equals(name)) {
                    return new LyannWebView(context, attrs);
                }
                return getDelegate().createView(parent, name, context, attrs);
            }

            @Nullable
            @Override
            public View onCreateView(@NonNull String name, @NonNull Context context, @NonNull AttributeSet attrs) {
                return onCreateView(null, name, context, attrs);
            }
        });
        super.onCreate(savedInstanceState);
        EmbeddedComponentManager.onActivityCreate(this);
    }
}
