"""packed_dataset.py
Data Hygiene (MinHash 5-gram Deduplication + Deterministic JSON Key Canonicalization)
+ Intra-Document Block-Diagonal Causal Attention Masking for Packed Sequences.
"""
import hashlib, json
import torch
from torch.utils.data import Dataset


def canonicalize_json_target(text: str) -> str:
    t = text.strip()
    if t.startswith("{") and t.endswith("}"):
        try:
            return json.dumps(json.loads(t), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        except Exception:
            return text
    return text


def minhash_signature(text: str, num_perm: int = 32) -> tuple:
    words = text.lower().split()
    shingles = [" ".join(words[i:i + 5]) for i in range(max(1, len(words) - 4))]
    sig = []
    for p in range(num_perm):
        prefix = f"{p}:".encode("utf-8")
        m = min(int.from_bytes(hashlib.blake2b(prefix + s.encode("utf-8"), digest_size=4).digest(), "little") for s in shingles)
        sig.append(m)
    return tuple(sig)


def deduplicate_rows(rows: list, max_jaccard: float = 0.85) -> list:
    kept, kept_sigs = [], []
    for row in rows:
        sig = minhash_signature(row.get("prompt", "") + " " + row.get("target", ""))
        is_dup = False
        for prev in kept_sigs[-256:]:
            overlap = sum(a == b for a, b in zip(sig, prev)) / len(sig)
            if overlap >= max_jaccard:
                is_dup = True
                break
        if not is_dup:
            row = dict(row)
            row["target"] = canonicalize_json_target(row.get("target", ""))
            kept.append(row)
            kept_sigs.append(sig)
    return kept


def build_intra_doc_causal_mask(doc_ids: torch.Tensor) -> torch.Tensor:
    """doc_ids: [B, T] integer document index per token position (0 = padding).
    Returns [B, 1, T, T] boolean mask where True = allowed to attend."""
    B, T = doc_ids.shape
    idx = torch.arange(T, device=doc_ids.device)
    causal = idx.unsqueeze(0) >= idx.unsqueeze(1)  # [T, T] lower triangular
    same_doc = (doc_ids.unsqueeze(2) == doc_ids.unsqueeze(1)) & (doc_ids.unsqueeze(2) > 0)
    mask = same_doc & causal.unsqueeze(0)
    diag = torch.eye(T, dtype=torch.bool, device=doc_ids.device).unsqueeze(0)
    return (mask | diag).unsqueeze(1)


class PackedSequenceDataset(Dataset):
    """Packs variable-length (prompt, sep=1, target, eos=1) sequences into fixed seq_len blocks
    with per-token doc_ids and prompt-masked labels (-100 on prompt tokens)."""

    def __init__(self, tokenized_pairs: list, seq_len: int = 1024, sep_id: int = 1, eos_id: int = 1):
        self.seq_len = seq_len
        self.blocks = []
        cur_x, cur_y, cur_doc = [], [], []
        doc_counter = 1

        for prompt_ids, target_ids in tokenized_pairs:
            full = list(prompt_ids) + [sep_id] + list(target_ids) + [eos_id]
            if len(full) < 3:
                continue
            if len(full) - 1 > seq_len:
                full = full[:seq_len + 1]
            x_part = full[:-1]
            y_part = ([-100] * len(prompt_ids)) + list(target_ids) + [eos_id]
            y_part = y_part[:len(x_part)]

            if len(cur_x) + len(x_part) > seq_len and cur_x:
                pad = seq_len - len(cur_x)
                self.blocks.append((
                    torch.tensor(cur_x + [0] * pad, dtype=torch.long),
                    torch.tensor(cur_y + [-100] * pad, dtype=torch.long),
                    torch.tensor(cur_doc + [0] * pad, dtype=torch.long),
                ))
                cur_x, cur_y, cur_doc = [], [], []
                doc_counter = 1

            cur_x.extend(x_part)
            cur_y.extend(y_part)
            cur_doc.extend([doc_counter] * len(x_part))
            doc_counter += 1

        if cur_x:
            pad = seq_len - len(cur_x)
            self.blocks.append((
                torch.tensor(cur_x + [0] * pad, dtype=torch.long),
                torch.tensor(cur_y + [-100] * pad, dtype=torch.long),
                torch.tensor(cur_doc + [0] * pad, dtype=torch.long),
            ))

    def __len__(self):
        return len(self.blocks)

    def __getitem__(self, idx):
        return self.blocks[idx]
