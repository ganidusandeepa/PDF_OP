package com.pdfop.app;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.LinearInterpolator;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.card.MaterialCardView;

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

        View.OnLayoutChangeListener reposition = (v, l, t, r, b, ol, ot, or, ob) -> {
            if (overlay.getParent() != null) {
                positionSpotlight(activity, overlay, anchor[0], nav, spotlight, card.root);
            }
        };
        overlay.addOnLayoutChangeListener(reposition);
        nav.addOnLayoutChangeListener(reposition);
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
                ViewGroup outer = (ViewGroup) child;
                ViewGroup content = outer;
                if (child instanceof MaterialCardView && outer.getChildCount() > 0
                        && outer.getChildAt(0) instanceof ViewGroup) {
                    content = (ViewGroup) outer.getChildAt(0);
                }
                if (content.getChildCount() > 0) {
                    return content.getChildAt(0);
                }
                return outer;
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
            int bottom = dp(activity, 22);
            if (navTop > 0 && navTop < overlayHeight) {
                bottom = Math.max(dp(activity, 18), overlayHeight - navTop + dp(activity, 14));
            }
            boolean changed = lp.bottomMargin != bottom;
            if (changed) {
                lp.bottomMargin = bottom;
                card.setLayoutParams(lp);
            }
            if (card instanceof CardScrollView) {
                int available = overlayHeight - bottom - dp(activity, 16);
                ((CardScrollView) card).setMaxHeight(Math.max(dp(activity, 140), available));
            }
        }
    }

    private static void finish(Activity activity, FrameLayout overlay, SpotlightView spotlight,
                               SharedPreferences prefs, Runnable onDismiss, boolean openTools) {
        if (overlay == null || overlay.getParent() == null) return;
        prefs.edit().putBoolean(KEY_SEEN, true).remove(KEY_STEP).apply();
        if (spotlight != null) spotlight.stop();
        Runnable cleanup = () -> {
            if (overlay.getParent() instanceof ViewGroup) {
                ((ViewGroup) overlay.getParent()).removeView(overlay);
            }
            if (openTools && !activity.isFinishing() && !activity.isDestroyed()) {
                BottomNavigationView nav = activity.findViewById(R.id.bottom_nav);
                if (nav != null) nav.setSelectedItemId(R.id.nav_tools);
            }
            if (onDismiss != null) onDismiss.run();
        };
        if (activity.isFinishing() || activity.isDestroyed()) {
            cleanup.run();
            return;
        }
        overlay.animate().cancel();
        overlay.animate().alpha(0f).setDuration(170).withEndAction(cleanup).start();
    }

    private static final class Card {
        CardScrollView root;
        MaterialCardView surface;
        LinearLayout content;
        TextView badge;
        TextView title;
        TextView body;
        MaterialButton skip;
        MaterialButton open;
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

        MaterialCardView surface = new MaterialCardView(activity);
        holder.surface = surface;
        surface.setCardBackgroundColor(Themes.color(activity,
                com.google.android.material.R.attr.colorSurfaceContainerHigh));
        surface.setRadius(dp(activity, 28));
        surface.setCardElevation(dp(activity, 8));
        surface.setStrokeWidth(0);

        LinearLayout card = new LinearLayout(activity);
        holder.content = card;
        card.setOrientation(LinearLayout.VERTICAL);
        int padH = dp(activity, 22);
        int padV = dp(activity, 20);
        card.setPadding(padH, padV, padH, padV);
        surface.addView(card, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        CardScrollView scroll = new CardScrollView(activity);
        holder.root = scroll;
        scroll.setFillViewport(false);
        scroll.setClipToPadding(false);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.addView(surface, new FrameLayout.LayoutParams(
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

        MaterialButton skip = makeButton(activity, activity.getString(R.string.onboarding_skip),
                ink, brand, onBrand, false);
        holder.skip = skip;
        actions.addView(skip);

        MaterialButton open = makeButton(activity, activity.getString(R.string.onboarding_show_tools),
                ink, brand, onBrand, true);
        holder.open = open;
        LinearLayout.LayoutParams openLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        openLp.leftMargin = dp(activity, 10);
        open.setLayoutParams(openLp);
        actions.addView(open);
        card.addView(actions);
        return holder;
    }

    private static MaterialButton makeButton(Activity activity, String label, int ink,
                                             int brand, int onBrand, boolean filled) {
        MaterialButton button = new MaterialButton(activity);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextSize(14f);
        button.setSingleLine(true);
        button.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        if (filled) {
            button.setTextColor(onBrand);
            button.setBackgroundTintList(ColorStateList.valueOf(brand));
        } else {
            button.setTextColor(ink);
            button.setBackgroundTintList(ColorStateList.valueOf(Color.TRANSPARENT));
            button.setRippleColor(ColorStateList.valueOf(0x337A8699));
        }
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
        private boolean pulsing;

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
            pulsing = true;
            animator = ValueAnimator.ofFloat(0f, 1f);
            animator.setDuration(1200);
            animator.setRepeatCount(3);
            animator.setRepeatMode(ValueAnimator.RESTART);
            animator.setInterpolator(new LinearInterpolator());
            animator.addUpdateListener(a -> {
                pulse = (float) a.getAnimatedValue();
                invalidate();
            });
            animator.addListener(new AnimatorListenerAdapter() {
                @Override
                public void onAnimationEnd(Animator animation) {
                    if (animator != null) {
                        pulsing = false;
                        pulse = 0f;
                        invalidate();
                    }
                }
            });
            animator.start();
        }

        void stop() {
            pulsing = false;
            if (animator != null) {
                ValueAnimator running = animator;
                animator = null;
                running.cancel();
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
            if (pulsing) {
                for (int i = 0; i < 2; i++) {
                    float p = (pulse + i * 0.5f) % 1f;
                    float spread = dp(22) * p;
                    pulseRect.set(hole.left - spread, hole.top - spread,
                            hole.right + spread, hole.bottom + spread);
                    float r = pulseRect.height() / 2f;
                    pulsePaint.setAlpha((int) (170 * (1f - p)));
                    canvas.drawRoundRect(pulseRect, r, r, pulsePaint);
                }
            }
            canvas.drawRoundRect(hole, radius, radius, borderPaint);

            // Bouncing arrow pointing down at the Tools tab.
            float cx = hole.centerX();
            float bounce = pulsing
                    ? (float) Math.sin(pulse * Math.PI * 2f) * dp(5) : 0f;
            float tipY = hole.top - dp(12) + bounce;
            float half = dp(9);
            float body = dp(13);
            arrowPath.reset();
            arrowPath.moveTo(cx, tipY);
            arrowPath.lineTo(cx - half, tipY - body);
            arrowPath.lineTo(cx + half, tipY - body);
            arrowPath.close();
            arrowPaint.setAlpha(pulsing
                    ? (int) (220 - 40 * ((float) Math.cos(pulse * Math.PI * 2f))) : 220);
            canvas.drawPath(arrowPath, arrowPaint);
        }

        private float dp(float value) {
            return value * density;
        }
    }
}
