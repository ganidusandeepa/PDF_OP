package com.pdfop.app;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.animation.DecelerateInterpolator;

import androidx.appcompat.app.AlertDialog;
import androidx.dynamicanimation.animation.DynamicAnimation;
import androidx.dynamicanimation.animation.FloatPropertyCompat;
import androidx.dynamicanimation.animation.SpringAnimation;
import androidx.dynamicanimation.animation.SpringForce;

import com.google.android.material.bottomsheet.BottomSheetBehavior;
import com.google.android.material.bottomsheet.BottomSheetDialog;

import java.util.Locale;

/**
 * Installs and wires the liquid-glass look across native views. Surfaces are
 * tagged in XML ({@code android:tag="glass:card"}) and enhanced after inflate,
 * or enhanced directly from code. Handles touch-reactive highlights, press
 * scaling, live blurred backdrop registration and dialog/sheet surfaces.
 */
public final class GlassUI {
    private GlassUI() {
    }

    /** Install the live blurred backdrop controller for an activity. */
    public static void install(Activity activity) {
        GlassBackdrop.install(activity);
    }

    /** Enhance every tagged descendant of {@code root}. */
    public static void enhanceTree(View root) {
        if (root == null) return;
        if (root instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) root;
            for (int i = 0; i < group.getChildCount(); i++) {
                enhanceTree(group.getChildAt(i));
            }
        }
        if (root.getTag() instanceof String) {
            String tag = (String) root.getTag();
            if (tag.startsWith("glass:")) {
                applyTag(root, tag);
            }
        }
    }

    private static void applyTag(View view, String tag) {
        if (view.getTag(R.id.glass_drawable_key) != null) return;
        String[] parts = tag.split(";");
        String styleName = parts[0].substring("glass:".length()).trim().toLowerCase(Locale.US);
        int style = styleFromName(styleName);
        float radius = -1f;
        boolean blur = true;
        boolean interactive = true;
        for (int i = 1; i < parts.length; i++) {
            String part = parts[i].trim();
            int eq = part.indexOf('=');
            if (eq <= 0) continue;
            String key = part.substring(0, eq).trim().toLowerCase(Locale.US);
            String value = part.substring(eq + 1).trim();
            if ("radius".equals(key)) {
                try {
                    radius = Float.parseFloat(value);
                } catch (Exception ignored) {
                }
            } else if ("blur".equals(key)) {
                blur = !"false".equalsIgnoreCase(value);
            } else if ("interactive".equals(key)) {
                interactive = !"false".equalsIgnoreCase(value);
            }
        }
        LiquidGlassDrawable drawable = new LiquidGlassDrawable(view.getContext(), style, radius);
        drawable.setBlurEnabled(blur);
        enhanceWith(view, drawable, interactive);
    }

    public static int styleFromName(String name) {
        if (name == null) return LiquidGlassDrawable.STYLE_CARD;
        switch (name) {
            case "card":
                return LiquidGlassDrawable.STYLE_CARD;
            case "bar":
                return LiquidGlassDrawable.STYLE_BAR;
            case "pill":
                return LiquidGlassDrawable.STYLE_PILL;
            case "button":
                return LiquidGlassDrawable.STYLE_BUTTON;
            case "icon":
                return LiquidGlassDrawable.STYLE_ICON;
            case "row":
                return LiquidGlassDrawable.STYLE_ROW;
            case "sheet":
                return LiquidGlassDrawable.STYLE_SHEET;
            case "search":
                return LiquidGlassDrawable.STYLE_SEARCH;
            case "tile":
                return LiquidGlassDrawable.STYLE_TILE;
            case "fab":
                return LiquidGlassDrawable.STYLE_FAB;
            case "nav":
                return LiquidGlassDrawable.STYLE_NAV;
            case "circle":
                return LiquidGlassDrawable.STYLE_CIRCLE;
            case "page":
                return LiquidGlassDrawable.STYLE_PAGE;
            case "progress":
                return LiquidGlassDrawable.STYLE_PROGRESS;
            case "dialog":
                return LiquidGlassDrawable.STYLE_DIALOG;
            case "input":
                return LiquidGlassDrawable.STYLE_INPUT;
            case "selected":
                return LiquidGlassDrawable.STYLE_SELECTED;
            case "danger":
                return LiquidGlassDrawable.STYLE_DANGER;
            case "swatch":
                return LiquidGlassDrawable.STYLE_SWATCH;
            case "tool":
                return LiquidGlassDrawable.STYLE_TOOL;
            default:
                return LiquidGlassDrawable.STYLE_CARD;
        }
    }

    /** Enhance a view with the given glass style. */
    public static LiquidGlassDrawable enhance(View view, int style) {
        if (view == null) return null;
        LiquidGlassDrawable existing = drawableOf(view);
        if (existing != null) return existing;
        LiquidGlassDrawable drawable = new LiquidGlassDrawable(view.getContext(), style);
        enhanceWith(view, drawable, true);
        return drawable;
    }

    /** Enhance a view with a custom corner radius (dp). */
    public static LiquidGlassDrawable enhance(View view, int style, float radiusDp) {
        if (view == null) return null;
        LiquidGlassDrawable existing = drawableOf(view);
        if (existing != null) return existing;
        LiquidGlassDrawable drawable = new LiquidGlassDrawable(view.getContext(), style, radiusDp);
        enhanceWith(view, drawable, true);
        return drawable;
    }

    private static void enhanceWith(View view, LiquidGlassDrawable drawable, boolean interactive) {
        view.setBackground(drawable);
        // Glass surfaces carry their own rim/specular depth; Android's elevation
        // shadow renders a sharp rectangular overlay through translucent glass
        // on some renderers (e.g. SwiftShader), so keep glass views flat.
        view.setStateListAnimator(null);
        view.setElevation(0f);
        view.setTranslationZ(0f);
        if (view instanceof ViewGroup) {
            view.setClipToOutline(true);
        }
        view.setTag(R.id.glass_drawable_key, drawable);
        bindLifecycle(view, drawable);
        if (interactive && !(view instanceof LiquidGlassView)) {
            Object touch = view.getTag(R.id.glass_touch_key);
            if (!(touch instanceof TouchListener)) {
                TouchListener listener = new TouchListener(view, drawable);
                view.setTag(R.id.glass_touch_key, listener);
                view.setOnTouchListener(listener);
            }
        }
    }

    static void bindLifecycle(View view, LiquidGlassDrawable drawable) {
        drawable.setHostView(view);
        Object existing = view.getTag(R.id.glass_lifecycle_key);
        if (existing instanceof Lifecycle) {
            ((Lifecycle) existing).drawable = drawable;
            return;
        }
        Lifecycle lifecycle = new Lifecycle(view, drawable);
        view.setTag(R.id.glass_lifecycle_key, lifecycle);
        view.addOnAttachStateChangeListener(lifecycle);
        if (view.isAttachedToWindow()) {
            lifecycle.register();
        }
    }

    public static LiquidGlassDrawable drawableOf(View view) {
        if (view == null) return null;
        Object tag = view.getTag(R.id.glass_drawable_key);
        return tag instanceof LiquidGlassDrawable ? (LiquidGlassDrawable) tag : null;
    }

    /** Toggle the selected (brand-tinted) state of a glass surface. */
    public static void setSelectedGlass(View view, boolean selected) {
        LiquidGlassDrawable drawable = drawableOf(view);
        if (drawable != null) drawable.setSelectedGlass(selected);
    }

    /** Style a BottomSheetDialog's window and content as a blurred glass sheet. */
    public static void styleSheet(BottomSheetDialog sheet, Activity activity, View content) {
        if (sheet == null) return;
        try {
            BottomSheetBehavior<android.widget.FrameLayout> behavior = sheet.getBehavior();
            if (behavior != null) {
                behavior.setSkipCollapsed(true);
                behavior.setState(BottomSheetBehavior.STATE_EXPANDED);
            }
            View sheetView = sheet.findViewById(com.google.android.material.R.id.design_bottom_sheet);
            if (sheetView != null) {
                sheetView.setBackgroundColor(Color.TRANSPARENT);
            }
            Window window = sheet.getWindow();
            if (window != null) {
                window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
                window.setDimAmount(0.36f);
            }
            if (content != null) {
                LiquidGlassDrawable drawable = drawableOf(content);
                if (drawable == null) {
                    drawable = enhance(content, LiquidGlassDrawable.STYLE_SHEET);
                }
                if (drawable != null) {
                    drawable.setBackdrop(GlassBackdrop.capture(activity));
                    drawable.setBlurEnabled(true);
                    content.setClipToOutline(true);
                }
            }
        } catch (Throwable ignored) {
        }
    }

    /** Style an AlertDialog panel with a blurred glass surface. */
    public static void styleAlertDialog(AlertDialog dialog, Activity activity) {
        if (dialog == null || dialog.getWindow() == null) return;
        try {
            Window window = dialog.getWindow();
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.setDimAmount(0.38f);
            View panel = dialog.findViewById(androidx.appcompat.R.id.parentPanel);
            if (panel == null) return;
            LiquidGlassDrawable drawable = drawableOf(panel);
            if (drawable == null) {
                drawable = new LiquidGlassDrawable(panel.getContext(),
                        LiquidGlassDrawable.STYLE_DIALOG);
                drawable.setBackdrop(GlassBackdrop.capture(activity));
                panel.setBackground(drawable);
                panel.setClipToOutline(true);
                panel.setTag(R.id.glass_drawable_key, drawable);
                bindLifecycle(panel, drawable);
            } else {
                drawable.setBackdrop(GlassBackdrop.capture(activity));
            }
        } catch (Throwable ignored) {
        }
    }

    /** Show an AlertDialog with the liquid-glass surface. */
    public static AlertDialog showAlert(AlertDialog dialog, Activity activity) {
        if (dialog == null) return null;
        dialog.show();
        styleAlertDialog(dialog, activity);
        return dialog;
    }

    /** Build and show an AlertDialog with the liquid-glass surface. */
    public static AlertDialog showAlert(AlertDialog.Builder builder, Activity activity) {
        if (builder == null) return null;
        AlertDialog dialog = builder.create();
        return showAlert(dialog, activity);
    }

    private static final class Lifecycle implements View.OnAttachStateChangeListener {
        private final View view;
        LiquidGlassDrawable drawable;

        Lifecycle(View view, LiquidGlassDrawable drawable) {
            this.view = view;
            this.drawable = drawable;
        }

        void register() {
            if (drawable == null) return;
            drawable.setHostView(view);
            if (drawable.usesLiveBackdrop()) {
                GlassBackdrop.registerGlass(view);
            }
            if (drawable.isAmbient()) GlassBackdrop.registerAmbient(drawable);
            view.invalidate();
        }

        @Override
        public void onViewAttachedToWindow(View v) {
            register();
        }

        @Override
        public void onViewDetachedFromWindow(View v) {
            GlassBackdrop.unregisterGlass(view);
            Object touch = view.getTag(R.id.glass_touch_key);
            if (touch instanceof TouchListener) {
                ((TouchListener) touch).cancel();
            }
            if (view.getScaleX() != 1f || view.getScaleY() != 1f) {
                view.setScaleX(1f);
                view.setScaleY(1f);
            }
        }
    }

    static final class TouchListener implements View.OnTouchListener {
        private final View view;
        private final LiquidGlassDrawable drawable;
        private ValueAnimator pressAnimator;
        private ValueAnimator ringAnimator;
        private SpringAnimation scaleXAnim;
        private SpringAnimation scaleYAnim;
        private float press;
        private boolean autoRelease;
        private final Runnable autoReleaseRunnable = () -> release(false);

        TouchListener(View view, LiquidGlassDrawable drawable) {
            this.view = view;
            this.drawable = drawable;
        }

        @Override
        public boolean onTouch(View v, MotionEvent event) {
            if (!v.isEnabled()) return false;
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    drawable.setHotspot(event.getX(), event.getY());
                    view.removeCallbacks(autoReleaseRunnable);
                    animatePress(1f, 110);
                    animateScale(drawable.getPressScale(), 1500f, 0.82f);
                    if (!v.isClickable() && !v.isLongClickable()) {
                        autoRelease = true;
                        view.postDelayed(autoReleaseRunnable, 220);
                    } else {
                        autoRelease = false;
                    }
                    break;
                case MotionEvent.ACTION_MOVE:
                    drawable.setHotspot(event.getX(), event.getY());
                    break;
                case MotionEvent.ACTION_UP:
                    view.removeCallbacks(autoReleaseRunnable);
                    autoRelease = false;
                    release(true);
                    break;
                case MotionEvent.ACTION_CANCEL:
                    view.removeCallbacks(autoReleaseRunnable);
                    autoRelease = false;
                    release(false);
                    break;
                default:
                    break;
            }
            return false;
        }

        void cancel() {
            view.removeCallbacks(autoReleaseRunnable);
            if (pressAnimator != null) {
                pressAnimator.cancel();
                pressAnimator = null;
            }
            if (ringAnimator != null) {
                ringAnimator.cancel();
                ringAnimator = null;
            }
            cancelScale();
            press = 0f;
            drawable.setPressProgress(0f);
        }

        private void release(boolean ripple) {
            if (ripple) {
                drawable.startRelease();
                if (ringAnimator != null) ringAnimator.cancel();
                ringAnimator = ValueAnimator.ofFloat(0f, 1f);
                ringAnimator.setDuration(460);
                ringAnimator.setInterpolator(new DecelerateInterpolator());
                ringAnimator.addUpdateListener(a -> drawable.setRingProgress((float) a.getAnimatedValue()));
                ringAnimator.start();
            }
            animatePress(0f, 220);
            animateScale(1f, 620f, 0.55f);
        }

        private void animatePress(float target, long duration) {
            if (pressAnimator != null) pressAnimator.cancel();
            pressAnimator = ValueAnimator.ofFloat(press, target);
            pressAnimator.setDuration(duration);
            pressAnimator.setInterpolator(new DecelerateInterpolator());
            pressAnimator.addUpdateListener(a -> {
                press = (float) a.getAnimatedValue();
                drawable.setPressProgress(press);
            });
            pressAnimator.start();
        }

        private void animateScale(float target, float stiffness, float dampingRatio) {
            if (target == 1f && view.getScaleX() == 1f && view.getScaleY() == 1f) return;
            cancelScale();
            scaleXAnim = springScale(DynamicAnimation.SCALE_X, view.getScaleX(),
                    target, stiffness, dampingRatio);
            scaleYAnim = springScale(DynamicAnimation.SCALE_Y, view.getScaleY(),
                    target, stiffness, dampingRatio);
            scaleXAnim.start();
            scaleYAnim.start();
        }

        private SpringAnimation springScale(FloatPropertyCompat<View> property,
                                            float start, float target,
                                            float stiffness, float dampingRatio) {
            SpringForce force = new SpringForce(target);
            force.setStiffness(stiffness);
            force.setDampingRatio(dampingRatio);
            SpringAnimation animation = new SpringAnimation(view, property);
            animation.setSpring(force);
            animation.setStartValue(start);
            return animation;
        }

        private void cancelScale() {
            if (scaleXAnim != null) {
                scaleXAnim.cancel();
                scaleXAnim = null;
            }
            if (scaleYAnim != null) {
                scaleYAnim.cancel();
                scaleYAnim = null;
            }
        }
    }
}
