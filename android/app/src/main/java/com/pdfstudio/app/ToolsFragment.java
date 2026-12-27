package com.pdfstudio.app;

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

import java.util.List;

/** Grid of every PDF Studio tool, grouped into sections. */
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
        for (ToolLauncher.Section section : ToolLauncher.sections()) {
            TextView header = new TextView(requireContext());
            header.setText(section.titleRes);
            header.setTextSize(14);
            header.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD));
            header.setTextColor(requireContext().getColor(R.color.ink_muted));
            int top = FormatUtils.dp(requireContext(), 18);
            int bottom = FormatUtils.dp(requireContext(), 4);
            header.setPadding(0, top, 0, bottom);
            container.addView(header);

            LinearLayout row = null;
            List<ToolLauncher.Tool> tools = section.tools;
            for (int i = 0; i < tools.size(); i++) {
                if (i % 4 == 0) {
                    row = new LinearLayout(requireContext());
                    row.setOrientation(LinearLayout.HORIZONTAL);
                    row.setLayoutParams(new LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
                    container.addView(row);
                }
                ToolLauncher.Tool tool = tools.get(i);
                View item = inflater.inflate(R.layout.item_tool, row, false);
                ImageView icon = item.findViewById(R.id.tool_icon);
                icon.setImageResource(tool.iconRes);
                icon.setImageTintList(android.content.res.ColorStateList.valueOf(
                        requireContext().getColor(R.color.brand_blue)));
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
