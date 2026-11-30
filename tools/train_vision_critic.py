"""Optional vision critic. Does not download weights.
   --self-test checks the 12 axis names and exits.
   A real fine-tune waits for EVELYN_DATA_DISK and an arbiter lease.
"""
import os, sys
AXES = [
    "overall_appeal", "lighting_drama", "color_harmony", "figure_ground_clarity",
    "skin_face_naturalness", "cloth_mesh_cleanliness", "style_unity", "composition_balance",
    "exposure_clipping", "camera_stability", "motion_weight", "cut_continuity"
]

def main():
    if len(AXES) != 12:
        return 1
    if not os.environ.get("EVELYN_DATA_DISK"):
        print("vision critic axes", len(AXES), "- no weights downloaded")
        return 0
    print("disk set; this script still does not fetch MobileCLIP or SigLIP on its own")
    return 0

if __name__ == "__main__":
    sys.exit(main())
