package com.pdfop.app;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.LinearInterpolator;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.content.ContextCompat;

import com.google.android.material.bottomnavigation.BottomNavigationView;

/**
 * First-launch quick tour that spotlights the Tools tab with a pulsing ring
 * and an animated callout. Shows once and can be dismissed with Skip.
 */
public final class ToolsOnboarding {
    private static final String KEY_SEEN = "onboarding_tools_seen";
    private static final String KEY_STEP = "onboarding_tools_step";
    private static final String TAG = "tools_onboarding";

    private ToolsOnboarding() {
    }

    public static boolean isShowing(Activity activity) {
        if (activity == null) return false;
        ViewGroup content = activity.findViewById(android.R.id.content);
        return content != null && content.findViewWithTag(TAG) != null;
    }

    /** Dismisses an active tour (for example when Back is pressed). */
    public static void dismiss(Activity activity) {
        if (activity == null) return;
        ViewGroup content = activity.findViewById(android.R.id.content);
        if (content == null) return;
        View overlay = content.findViewWithTag(TAG);
        if (!(overlay instanceof FrameLayout)) return;
        FrameLayout frame = (FrameLayout) overlay;
        SpotlightView spotlight = frame.getChildCount() > 0
                && frame.getChildAt(0) instanceof SpotlightView
                ? (SpotlightView) frame.getChildAt(0) : null;
        SharedPreferences prefs = activity.getSharedPreferences(
                PdfStudioApplication.PREFS, Context.MODE_PRIVATE);
        finish(activity, frame, spotlight, prefs, null, false);
    }

    public static boolean maybeShow(Activity activity, BottomNavigationView nav, Runnable onDismiss) {
        if (activity == null || nav == null || activity.isFinishing() || activity.isDestroyed()) {
            return false;
        }
        SharedPreferences prefs = activity.getSharedPreferences(
                PdfStudioApplication.PREFS, Context.MODE_PRIVATE);
        if (prefs.getBoolean(KEY_SEEN, false)) return false;
        ViewGroup content = activity.findViewById(android.R.id.content);
        if (content == null || content.findViewWithTag(TAG) != null) return false;
        View firstAnchor = nav.findViewById(R.id.nav_tools);
        if (firstAnchor == null) return false;
        final int savedStep = prefs.getInt(KEY_STEP, 0);
        final View[] anchor = {firstAnchor};

        final FrameLayout overlay = new FrameLayout(activity);
        overlay.setTag(TAG);
        overlay.setClickable(true);
        overlay.setFocusable(true);
        final SpotlightView spotlight = new SpotlightView(activity);
        overlay.addView(spotlight, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        final Card card = buildCard(activity);
        FrameLayout.LayoutParams cardLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        int side = dp(activity, 18);
        cardLp.setMargins(side, 0, side, dp(activity, 22));
        card.root.setLayoutParams(cardLp);

        card.skip.setOnClickListener(v -> {
            animatePress(v);
            v.postDelayed(() -> finish(activity, overlay, spotlight, prefs, onDismiss, false), 70);
        });
        card.open.setOnClickListener(v -> {
            animatePress(v);
            v.postDelayed(() -> showToolsStep(activity, overlay, spotlight, card, nav, anchor,
                    prefs, onDismiss), 70);
        });

        final boolean[] positionPending = {false};
        overlay.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            if (positionPending[0]) return;
            positionPending[0] = true;
            overlay.post(() -> {
                positionPending[0] = false;
                if (overlay.getParent() != null) {
                    positionSpotlight(activity, overlay, anchor[0], nav, spotlight, card.root);
                }
            });
        });
        overlay.addView(card.root);
        content.addView(overlay, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        if (savedStep == 2) {
            overlay.setAlpha(1f);
            card.root.setAlpha(1f);
            spotlight.start();
            applyToolsStep(activity, overlay, spotlight, card, nav, anchor, prefs, onDismiss);
            return true;
        }
        prefs.edit().putInt(KEY_STEP, 1).apply();
        overlay.setAlpha(0f);
        overlay.animate().alpha(1f).setDuration(220).start();
        card.root.setTranslationY(dp(activity, 26));
        card.root.setAlpha(0f);
        card.root.animate().translationY(0f).alpha(1f).setDuration(340)
                .setInterpolator(new DecelerateInterpolator()).start();

        firstAnchor.post(() -> {
            if (overlay.getParent() != null) {
                positionSpotlight(activity, overlay, anchor[0], nav, spotlight, card.root);
            }
        });
        spotlight.start();
        return true;
    }

    private static void showToolsStep(Activity activity, FrameLayout overlay, SpotlightView spotlight,
                                      Card card, BottomNavigationView nav, View[] anchor,
                                      SharedPreferences prefs, Runnable onDismiss) {
        if (overlay.getParent() == null) return;
        prefs.edit().putInt(KEY_STEP, 2).apply();
        card.root.animate().alpha(0f).translationY(dp(activity, 12)).setDuration(140)
                .withEndAction(() -> {
                    if (overlay.getParent() == null) return;
                    applyToolsStep(activity, overlay, spotlight, card, nav, anchor, prefs, onDismiss);
                    card.root.setAlpha(0f);
                    card.root.setTranslationY(dp(activity, 18));
                    card.root.animate().alpha(1f).translationY(0f).setDuration(300)
                            .setInterpolator(new DecelerateInterpolator()).start();
                }).start();
    }

    private static void applyToolsStep(Activity activity, FrameLayout overlay,
                                       SpotlightView spotlight, Card card, BottomNavigationView nav,
                                       View[] anchor, SharedPreferences prefs, Runnable onDismiss) {
        nav.setSelectedItemId(R.id.nav_tools);
        card.badge.setText(R.string.onboarding_tools_step2_badge);
        card.title.setText(R.string.onboarding_tools_step2_title);
        card.body.setText(R.string.onboarding_tools_step2_body);
        card.skip.setVisibility(View.GONE);
        card.open.setText(R.string.onboarding_done);
        card.open.setOnClickListener(v -> {
            animatePress(v);
            v.postDelayed(() -> finish(activity, overlay, spotlight,
                    prefs, onDismiss, false), 70);
        });
        bindToolsStepAnchor(activity, overlay, spotlight, card.root, nav, anchor, 0);
    }

    private static void bindToolsStepAnchor(Activity activity, FrameLayout overlay,
                                            SpotlightView spotlight, View card,
                                            BottomNavigationView nav, View[] anchor, int attempt) {
        if (overlay.getParent() == null) return;
        View row = findToolsRow(activity);
        View container = activity.findViewById(R.id.tools_container);
        View target = row != null ? row : container;
        if (target != null && (row != null || target.getHeight() > 0)) {
            anchor[0] = target;
            positionSpotlight(activity, overlay, target, nav, spotlight, card);
            if (row != null) {
                target.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
                    if (overlay.getParent() != null && anchor[0] == v) {
                        positionSpotlight(activity, overlay, v, nav, spotlight, card);
                    }
                });
            }
            return;
        }
        if (attempt < 10) {
            overlay.postDelayed(() -> bindToolsStepAnchor(activity, overlay, spotlight,
                    card, nav, anchor, attempt + 1), 120);
        }
    }

    private static View findToolsRow(Activity activity) {
        View container = activity.findViewById(R.id.tools_container);
        if (!(container instanceof ViewGroup)) return null;
        ViewGroup group = (ViewGroup) container;
        for (int i = 0; i < group.getChildCount(); i++) {
            View child = group.getChildAt(i);
            if (child instanceof ViewGroup && child.getVisibility() == View.VISIBLE
                    && child.getWidth() > 0 && child.getHeight() > 0) {
                ViewGroup card = (ViewGroup) child;
                if (card.getChildCount() > 0 && card.getChildAt(0) instanceof ViewGroup) {
                    return card.getChildAt(0);
                }
                return child;
            }
        }
        return null;
    }

    private static void positionSpotlight(Activity activity, FrameLayout overlay, View anchor,
                                          BottomNavigationView nav, SpotlightView spotlight,
                                          View card) {
        if (anchor == null || overlay == null || nav == null || card == null) return;
        int[] anchorLoc = new int[2];
        int[] overlayLoc = new int[2];
        int[] navLoc = new int[2];
        anchor.getLocationInWindow(anchorLoc);
        overlay.getLocationInWindow(overlayLoc);
        nav.getLocationInWindow(navLoc);
        spotlight.setAnchor(anchorLoc[0] - overlayLoc[0], anchorLoc[1] - overlayLoc[1],
                anchor.getWidth(), anchor.getHeight());
        int overlayHeight = overlay.getHeight();
        if (overlayHeight <= 0) {
            overlayHeight = activity.getResources().getDisplayMetrics().heightPixels;
        }
        int navTop = navLoc[1] - overlayLoc[1];
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) card.getLayoutParams();
        if (lp != null) {
            int bottom = Math.max(dp(activity, 18), overlayHeight - navTop + dp(activity, 16));
            boolean changed = lp.bottomMargin != bottom;
            if (changed) {
                lp.bottomMargin = bottom;
                card.setLayoutParams(lp);
            }
            if (card instanceof CardScrollView) {
                int available = overlayHeight - bottom - dp(activity, 8);
                ((CardScrollView) card).setMaxHeight(Math.max(dp(activity, 120), available));
            }
        }
    }

    private static void finish(Activity activity, FrameLayout overlay, SpotlightView spotlight,
                               SharedPreferences prefs, Runnable onDismiss, boolean openTools) {
        if (overlay.getParent() == null) return;
        prefs.edit().putBoolean(KEY_SEEN, true).remove(KEY_STEP).apply();
        if (spotlight != null) spotlight.stop();
        overlay.animate().alpha(0f).setDuration(170).withEndAction(() -> {
            ViewGroup parent = (ViewGroup) overlay.getParent();
            if (parent != null) parent.removeView(overlay);
            if (openTools && !activity.isFinishing() && !activity.isDestroyed()) {
                BottomNavigationView nav = activity.findViewById(R.id.bottom_nav);
                if (nav != null) nav.setSelectedItemId(R.id.nav_tools);
            }
            if (onDismiss != null) onDismiss.run();
        }).start();
    }

    private static final class Card {
        CardScrollView root;
        LinearLayout content;
        TextView badge;
        TextView title;
        TextView body;
        TextView skip;
        TextView open;
    }

    private static final class CardScrollView extends android.widget.ScrollView {
        private int maxHeight = Integer.MAX_VALUE;

        CardScrollView(Context context) {
            super(context);
        }

        void setMaxHeight(int height) {
            if (height > 0 && height != maxHeight) {
                maxHeight = height;
                requestLayout();
            }
        }

        @Override
        protected void onMeasure(int widthSpec, int heightSpec) {
            int capped = MeasureSpec.makeMeasureSpec(maxHeight, MeasureSpec.AT_MOST);
            super.onMeasure(widthSpec, capped);
        }
    }

    private static Card buildCard(Activity activity) {
        int ink = Themes.color(activity, R.attr.pdfInk);
        int muted = Themes.color(activity, R.attr.pdfInkMuted);
        int brand = Themes.color(activity, R.attr.pdfBrand);
        int onBrand = Themes.color(activity, com.google.android.material.R.attr.colorOnPrimary);
        Card holder = new Card();

        LinearLayout card = new LinearLayout(activity);
        holder.content = card;
        card.setOrientation(LinearLayout.VERTICAL);
        LiquidGlassDrawable glass = GlassUI.enhance(card, LiquidGlassDrawable.STYLE_DIALOG);
        if (glass != null) {
            glass.setBackdrop(GlassBackdrop.capture(activity));
        }
        int padH = dp(activity, 22);
        int padV = dp(activity, 20);
        card.setPadding(padH, padV, padH, padV);
        CardScrollView scroll = new CardScrollView(activity);
        holder.root = scroll;
        scroll.setFillViewport(false);
        scroll.setClipToPadding(false);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.addView(card, new android.widget.ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView badge = new TextView(activity);
        holder.badge = badge;
        badge.setText(R.string.onboarding_tools_badge);
        badge.setTextColor(brand);
        badge.setTextSize(11);
        badge.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD));
        badge.setLetterSpacing(0.12f);
        card.addView(badge);

        TextView title = new TextView(activity);
        holder.title = title;
        title.setText(R.string.onboarding_tools_title);
        title.setTextColor(ink);
        title.setTextSize(20);
        title.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD));
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        titleLp.topMargin = dp(activity, 6);
        title.setLayoutParams(titleLp);
        card.addView(title);

        TextView body = new TextView(activity);
        holder.body = body;
        body.setText(R.string.onboarding_tools_body);
        body.setTextColor(muted);
        body.setTextSize(14);
        body.setLineSpacing(dp(activity, 3), 1f);
        LinearLayout.LayoutParams bodyLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bodyLp.topMargin = dp(activity, 8);
        body.setLayoutParams(bodyLp);
        card.addView(body);

        LinearLayout actions = new LinearLayout(activity);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams actionsLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        actionsLp.topMargin = dp(activity, 18);
        actions.setLayoutParams(actionsLp);

        TextView skip = makeButton(activity, activity.getString(R.string.onboarding_skip),
                0x00000000, ink, 0x337A8699, false);
        holder.skip = skip;
        actions.addView(skip);

        TextView open = makeButton(activity, activity.getString(R.string.onboarding_show_tools),
                brand, onBrand, 0, true);
        holder.open = open;
        LinearLayout.LayoutParams openLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        openLp.leftMargin = dp(activity, 10);
        open.setLayoutParams(openLp);
        actions.addView(open);
        card.addView(actions);
        return holder;
    }

    private static TextView makeButton(Activity activity, String label, int fill, int textColor,
                                       int stroke, boolean bold) {
        TextView button = new TextView(activity);
        button.setText(label);
        button.setTextColor(textColor);
        button.setTextSize(14);
        button.setGravity(Gravity.CENTER);
        button.setSingleLine(true);
        button.setClickable(true);
        button.setFocusable(true);
        button.setTypeface(Typeface.create("sans-serif-medium",
                bold ? Typeface.BOLD : Typeface.NORMAL));
        int padH = dp(activity, 20);
        int padV = dp(activity, 11);
        button.setPadding(padH, padV, padH, padV);
        GlassUI.enhance(button, bold
                ? LiquidGlassDrawable.STYLE_FAB : LiquidGlassDrawable.STYLE_BUTTON);
        return button;
    }

    private static void animatePress(View v) {
        v.animate().scaleX(0.95f).scaleY(0.95f).setDuration(80).start();
    }

    private static int dp(Context context, float value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    /** Dims the screen with a soft spotlight and animated pulse around the Tools tab. */
    private static final class SpotlightView extends View {
        private final Paint dimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint pulsePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint borderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint arrowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path scrimPath = new Path();
        private final Path arrowPath = new Path();
        private final RectF hole = new RectF();
        private final RectF pulseRect = new RectF();
        private final float density;
        private final int brand;
        private ValueAnimator animator;
        private float pulse;

        SpotlightView(Context context) {
            super(context);
            density = context.getResources().getDisplayMetrics().density;
            brand = Themes.color(context, R.attr.pdfBrand);
            dimPaint.setColor(0xB8000000);
            dimPaint.setStyle(Paint.Style.FILL);
            pulsePaint.setStyle(Paint.Style.STROKE);
            pulsePaint.setStrokeWidth(dp(5));
            pulsePaint.setColor(brand);
            borderPaint.setStyle(Paint.Style.STROKE);
            borderPaint.setStrokeWidth(dp(2.5f));
            borderPaint.setColor(brand);
            arrowPaint.setStyle(Paint.Style.FILL);
            arrowPaint.setColor(brand);
            setLayerType(LAYER_TYPE_HARDWARE, null);
        }

        void setAnchor(float left, float top, float width, float height) {
            float pad = dp(7);
            hole.set(left - pad, top - pad, left + width + pad, top + height + pad);
            invalidate();
        }

        void start() {
            stop();
            animator = ValueAnimator.ofFloat(0f, 1f);
            animator.setDuration(1500);
            animator.setRepeatCount(ValueAnimator.INFINITE);
            animator.setInterpolator(new LinearInterpolator());
            animator.addUpdateListener(a -> {
                pulse = (float) a.getAnimatedValue();
                invalidate();
            });
            animator.start();
        }

        void stop() {
            if (animator != null) {
                animator.cancel();
                animator = null;
            }
        }

        @Override
        protected void onDetachedFromWindow() {
            super.onDetachedFromWindow();
            stop();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (hole.isEmpty()) return;
            float radius = hole.height() / 2f;

            // Cut a soft rounded hole out of the dim scrim.
            scrimPath.reset();
            scrimPath.setFillType(Path.FillType.EVEN_ODD);
            scrimPath.addRect(0, 0, getWidth(), getHeight(), Path.Direction.CW);
            scrimPath.addRoundRect(hole, radius, radius, Path.Direction.CW);
            canvas.drawPath(scrimPath, dimPaint);

            // Expanding pulse rings around the highlighted tab.
            for (int i = 0; i < 2; i++) {
                float p = (pulse + i * 0.5f) % 1f;
                float spread = dp(22) * p;
                pulseRect.set(hole.left - spread, hole.top - spread,
                        hole.right + spread, hole.bottom + spread);
                float r = pulseRect.height() / 2f;
                pulsePaint.setAlpha((int) (170 * (1f - p)));
                canvas.drawRoundRect(pulseRect, r, r, pulsePaint);
            }
            canvas.drawRoundRect(hole, radius, radius, borderPaint);

            // Bouncing arrow pointing down at the Tools tab.
            float cx = hole.centerX();
            float bounce = (float) Math.sin(pulse * Math.PI * 2f) * dp(5);
            float tipY = hole.top - dp(12) + bounce;
            float half = dp(9);
            float body = dp(13);
            arrowPath.reset();
            arrowPath.moveTo(cx, tipY);
            arrowPath.lineTo(cx - half, tipY - body);
            arrowPath.lineTo(cx + half, tipY - body);
            arrowPath.close();
            arrowPaint.setAlpha((int) (220 - 40 * ((float) Math.cos(pulse * Math.PI * 2f))));
            canvas.drawPath(arrowPath, arrowPaint);
        }

        private float dp(float value) {
            return value * density;
        }
    }
}
