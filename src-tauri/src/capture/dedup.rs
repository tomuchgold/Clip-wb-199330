use sha2::{Digest, Sha256};

pub fn hash_parts(parts: &[&[u8]]) -> String {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update(part);
    }
    hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub fn should_skip_duplicate(captured_at: i64, now_ms: i64, window_ms: i64) -> bool {
    captured_at >= now_ms.saturating_sub(window_ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_is_stable_and_distinct() {
        let a = hash_parts(&[b"text", b"hello"]);
        let b = hash_parts(&[b"text", b"hello"]);
        let c = hash_parts(&[b"text", b"world"]);
        assert_eq!(a.len(), 64);
        assert_eq!(a, b);
        assert_ne!(a, c);
    }
}
