package com.pdfop.app;

import android.graphics.Typeface;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;

import com.google.android.material.card.MaterialCardView;

import java.util.List;

/** Grid of every PDF OP tool, grouped into sections. */
public class ToolsFragment extends Fragment {
    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container,
                             @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_tools, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        LinearLayout container = view.findViewById(R.id.tools_container);
        LayoutInflater inflater = LayoutInflater.from(requireContext());
        int cardPad = FormatUtils.dp(requireContext(), 8);
        int headerTop = FormatUtils.dp(requireContext(), 22);
        int headerBottom = FormatUtils.dp(requireContext(), 10);
        int sectionGap = FormatUtils.dp(requireContext(), 4);

        for (ToolLauncher.Section section : ToolLauncher.sections()) {
            TextView header = new TextView(requireContext());
            header.setText(section.titleRes);
            header.setTextSize(11);
            header.setAllCaps(true);
            header.setLetterSpacing(0.09f);
            header.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
            header.setTextColor(Themes.color(requireContext(), R.attr.pdfInkMuted));
            header.setPadding(FormatUtils.dp(requireContext(), 2), headerTop,
                    FormatUtils.dp(requireContext(), 2), headerBottom);
            container.addView(header);

            MaterialCardView cardView = new MaterialCardView(requireContext());
            cardView.setRadius(FormatUtils.dp(requireContext(), 24));
            cardView.setCardElevation(FormatUtils.dp(requireContext(), 1));
            cardView.setCardBackgroundColor(Themes.color(requireContext(),
                    com.google.android.material.R.attr.colorSurfaceContainerLow));
            LinearLayout card = new LinearLayout(requireContext());
            card.setOrientation(LinearLayout.VERTICAL);
            card.setPadding(cardPad, cardPad, cardPad, cardPad);
            cardView.addView(card, new android.widget.FrameLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
            LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            cardLp.bottomMargin = sectionGap;
            container.addView(cardView, cardLp);

            LinearLayout row = null;
            List<ToolLauncher.Tool> tools = section.tools;
            for (int i = 0; i < tools.size(); i++) {
                if (i % 4 == 0) {
                    row = new LinearLayout(requireContext());
                    row.setOrientation(LinearLayout.HORIZONTAL);
                    row.setBaselineAligned(false);
                    row.setLayoutParams(new LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.MATCH_PARENT,
                            LinearLayout.LayoutParams.WRAP_CONTENT));
                    card.addView(row);
                }
                ToolLauncher.Tool tool = tools.get(i);
                View item = inflater.inflate(R.layout.item_tool, row, false);
                ImageView icon = item.findViewById(R.id.tool_icon);
                icon.setImageResource(tool.iconRes);
                icon.setImageTintList(android.content.res.ColorStateList.valueOf(
                        Themes.color(requireContext(), R.attr.pdfBrand)));
                TextView label = item.findViewById(R.id.tool_label);
                label.setText(tool.labelRes);
                item.setOnClickListener(v -> {
                    if (getActivity() != null) ToolLauncher.launch(getActivity(), tool);
                });
                row.addView(item);
            }
            if (row != null) {
                int remainder = tools.size() % 4;
                if (remainder != 0) {
                    for (int i = remainder; i < 4; i++) {
                        View spacer = new View(requireContext());
                        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                                0, 1, 1f);
                        spacer.setLayoutParams(lp);
                        row.addView(spacer);
                    }
                }
            }
        }
    }
}
