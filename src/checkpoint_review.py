"""Build a two-state checkpoint review from the standardized test results.

AI assistance: OpenAI Codex implemented the review table and figure.
"""

import argparse
from pathlib import Path

from .data import read_csv, write_csv

METRICS = (
    ("equal_state_average_precision", "equal_state_ap_rank"),
    ("equal_state_f1", "equal_state_f1_rank"),
    ("ma_shared_average_precision", "ma_ap_rank"),
    ("vermont_average_precision", "vermont_ap_rank"),
    ("ma_shared_f1", "ma_f1_rank"),
    ("vermont_f1", "vermont_f1_rank"),
)
MODEL_NOTES = {
    "Early frozen CNN": "Frozen image encoder and deer head trained on first frames.",
    "Early fine-tuned CNN": "First-frame training with the final CNN block updated.",
    "Early burst-trained head": "Frozen CNN and burst-supervised head at learning rate 0.003.",
    "Burst-trained LR 0.001": "Lower-rate frozen encoder and burst-supervised head.",
    "Web release (LR 0.010)": "Frozen encoder and burst-supervised checkpoint served by the web app.",
    "Frozen head control": "Frozen encoder arm of the matched final-block comparison.",
    "Matched final-block fine-tune": "Burst supervision with both the last CNN block and the head updated.",
    "Expanded 4,000 MA": "Frozen encoder and head trained on 4,000 Massachusetts bursts.",
    "Mixed 3,000 MA + 1,000 NH": "Same 4,000-burst budget with 1,000 bursts from New Hampshire.",
    "Wider crop checkpoint": "Burst-trained head after trimming camera metadata bands and preserving frame width.",
}


def review(output):
    rows = read_csv(output / "ranking.csv")
    for row in rows:
        for metric in ("average_precision", "f1"):
            state_values = [float(row[f"{state}_{metric}"]) for state in ("ma_shared", "vermont")]
            row[f"equal_state_{metric}"] = sum(state_values) / 2
    for metric, rank in METRICS:
        scores = sorted((round(float(row[metric]), 10) for row in rows), reverse=True)
        for row in rows:
            row[rank] = scores.index(round(float(row[metric]), 10)) + 1
    rows.sort(key=lambda row: (row["equal_state_ap_rank"], row["vermont_ap_rank"]))
    write_csv(output / "two_state_review.csv", rows[0].keys(), rows)
    write_markdown(output, rows)
    plot(output, rows)


def write_markdown(output, rows):
    text = [
        "# Standardized model comparison", "",
        "Every checkpoint uses maximum frame score, the same 1,250 Massachusetts validation "
        "bursts for cutoff selection, and the same test bursts within each state. The main "
        "ranking averages Massachusetts and Vermont average precision, giving each state equal weight. "
        "State F1, recall and error counts use the cutoff selected for F1 on Massachusetts validation.", "",
        "| Rank | Checkpoint | Two-state AP | Two-state F1 | MA AP | VT AP | MA F1 | VT F1 | MA deer found / false alarms | VT deer found / false alarms |",
        "| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |",
    ]
    for row in rows:
        metrics = ["equal_state_average_precision", "equal_state_f1", "ma_shared_average_precision",
                   "vermont_average_precision", "ma_shared_f1", "vermont_f1"]
        parts = [str(row["equal_state_ap_rank"]), row["model"], *(f"{float(row[key]):.3f}" for key in metrics)]
        parts.extend(f"{row[state+'_tp']} / {row[state+'_fp']}" for state in ("ma_shared", "vermont"))
        text.append("| " + " | ".join(parts) + " |")
    f2 = {(row["model"], row["cohort"]): row for row in read_csv(output / "all_scores.csv")
          if row["aggregation"] == "max" and row["cutoff_selection"] == "f2"}
    text.extend([
        "", "## Review with recall-weighted cutoffs", "",
        "Each cutoff maximizes F2 on Massachusetts validation. F2 gives more weight to recovering deer bursts.",
        "", "| Checkpoint | MA missed / false alarms | VT missed / false alarms | MA F2 | VT F2 |",
        "| --- | --- | --- | ---: | ---: |",
    ])
    for model in (row["model"] for row in rows):
        ma_row = f2[model, "MA shared 899"]
        vt_row = f2[model, "VT external 897"]
        text.append(f"| {model} | {ma_row['fn']} / {ma_row['fp']} | {vt_row['fn']} / {vt_row['fp']} | "
                    f"{float(ma_row['f2']):.3f} | {float(vt_row['f2']):.3f} |")
    text.extend(["", "## What changed in each checkpoint", ""])
    for row in rows:
        label = row["model"]
        text.append(f"- **{label}.** {MODEL_NOTES.get(label, 'See the checkpoint inventory for its source.')}")
    text.extend([
        "", "Massachusetts has 899 shared test bursts with 91 deer. Vermont has 897 bursts with 138 deer. "
        "The expanded Massachusetts cohort, first-frame results, and results at F2 cutoffs are in [all scores](all_scores.csv). "
        "These test cohorts were previously evaluated.", "",
        "[Figure](two_state_review.png) · [Full comparison](two_state_review.csv) · [Checkpoint inventory](checkpoint_inventory.csv)", "",
    ])
    (output / "two_state_review.md").write_text("\n".join(text), encoding="utf-8")


def plot(output, rows):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.lines import Line2D

    bg, fg, muted = "#101d18", "#edf5ed", "#a8bfaf"
    ma, vt, gold = "#72bda6", "#c4a9f0", "#f2d68b"
    fig, ax = plt.subplots(figsize=(16, 9), dpi=120, facecolor=bg)
    fig.subplots_adjust(left=.045, right=.955, bottom=.17, top=.80)
    fig.text(.045,.92,"Deer models across both test regions",fontsize=28,color=fg,weight="bold")
    fig.text(.046,.873,"Same test bursts and burst scoring for every checkpoint   •   Ranked by mean of both state AP scores",
             fontsize=12.5,color=muted)
    ax.set(xlim=(0,1), ylim=(-.65,len(rows)+.8), facecolor=bg)
    ax.axis("off")
    headings = ((.0,"Rank"),(.05,"Checkpoint"),(.42,"MA / VT average precision"),
                (.66,"Mean AP"),(.75,"Mean F1"),(.84,"MA F1"),(.935,"VT F1"))
    for x, label in headings:
        ax.text(x,len(rows)+.35,label,fontsize=11.5,color=muted,weight="bold",va="center")
    ax.hlines(len(rows)-.12,0,1,color="#456055",linewidth=1)
    for index,row in enumerate(rows):
        y=len(rows)-1-index+.36
        rank=row["equal_state_ap_rank"]
        color=gold if rank==1 else fg
        ax.text(.0,y,str(rank),color=color,fontsize=12,weight="bold",va="center")
        ax.text(.05,y,row["model"],color=color,fontsize=12,va="center",weight="bold" if rank==1 else "normal")
        for prefix, bar_color, offset in (("ma_shared",ma,.125),("vermont",vt,-.125)):
            value=float(row[f"{prefix}_average_precision"])
            width=.20*value/.80
            ax.barh(y+offset,width,left=.42,height=.17,color=bar_color)
            ax.text(.426+width,y+offset,f"{value:.3f}",ha="left",va="center",
                    color=bar_color,fontsize=8.3,weight="bold")
        for x,key,value_color in ((.66,"equal_state_average_precision",color),
                                  (.75,"equal_state_f1",gold if row["equal_state_f1_rank"]==1 else fg),
                                  (.84,"ma_shared_f1",ma),(.935,"vermont_f1",vt)):
            ax.text(x,y,f"{float(row[key]):.3f}",color=value_color,fontsize=11.5,va="center",
                    weight="bold" if rank==1 else "normal")
        ax.hlines(y-.45,0,1,color="#283f35",linewidth=.65)
    fig.legend(handles=[
        Line2D([0],[0],color=ma,lw=7,label="Massachusetts · 899 bursts"),
        Line2D([0],[0],color=vt,lw=7,label="Vermont · 897 bursts"),
    ],loc="lower left",bbox_to_anchor=(.045,.09),ncol=2,frameon=False,labelcolor=fg,fontsize=11,
        borderaxespad=0)
    fig.text(.045,.053,"AP measures ranking across all thresholds. F1 uses each model’s Massachusetts validation cutoff. The test cohorts were previously evaluated.",
             color=muted,fontsize=10.5)
    fig.savefig(output / "two_state_review.png", facecolor=bg)
    plt.close(fig)


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--results", type=Path, default=Path("models/checkpoint_comparison_2028"))
    review(parser.parse_args().results)
