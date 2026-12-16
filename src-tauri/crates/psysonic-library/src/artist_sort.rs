//! Display-name → sort/bucket key (Navidrome `SanitizeFieldForSortingNoArticle` subset).

/// Navidrome default (`utils/str/sanitize_strings_test.go`).
pub const DEFAULT_IGNORED_ARTICLES: &str = "The El La Los Las Le Les Os As O A";

/// Strip leading articles from a display name (case-insensitive article match).
pub fn strip_leading_articles(name: &str, ignored_articles: &str) -> String {
    let trimmed = name.trim();
    for article in ignored_articles.split(' ').filter(|s| !s.is_empty()) {
        let prefix = format!("{} ", article);
        // `prefix` is ASCII; use `get` so we never slice inside a multibyte rune
        // (e.g. probing "The " / "El " on CJK names must not panic).
        let Some(head) = trimmed.get(..prefix.len()) else {
            continue;
        };
        if head.eq_ignore_ascii_case(&prefix) {
            return trimmed
                .get(prefix.len()..)
                .map(str::trim_start)
                .unwrap_or("")
                .to_string();
        }
    }
    trimmed.to_string()
}

/// Lowercase sort key used for SQL `ORDER BY` and UI letter buckets.
pub fn sort_key_for_display_name(name: &str, ignored_articles: &str) -> String {
    strip_leading_articles(name, ignored_articles).to_lowercase()
}

pub fn ignored_articles_or_default(ignored_articles: Option<&str>) -> &str {
    match ignored_articles.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => s,
        None => DEFAULT_IGNORED_ARTICLES,
    }
}

/// Key for a track-derived display name, not necessarily `artist.name`. Resolve
/// articles from the representative's folder, then the whole-server sync state.
/// Never borrow a server-wide `name_sort`: its name or folder rules may differ.
/// Arguments are trusted SQL expressions, not request values.
pub(crate) fn track_credit_sort_key_sql(name: &str, server: &str, library: &str) -> String {
    format!(
        "psysonic_artist_sort_key(COALESCE({name}, ''), COALESCE(\
           (SELECT NULLIF(TRIM(ss.ignored_articles), '') FROM sync_state ss \
            WHERE ss.server_id = {server} AND ss.library_scope = COALESCE({library}, '')), \
           (SELECT NULLIF(TRIM(ss.ignored_articles), '') FROM sync_state ss \
            WHERE ss.server_id = {server} AND ss.library_scope = '')))"
    )
}

/// The same bucket predicate for indexed and track-derived canonical keys.
pub(crate) fn letter_bucket_filter(
    column: &str,
    bucket: &str,
) -> Option<crate::filter::SqlFragment> {
    use rusqlite::types::Value;
    let mut params = Vec::new();
    let sql = match bucket {
        "#" => format!("SUBSTR({column}, 1, 1) GLOB '[0-9]'"),
        "OTHER" => format!(
            "LENGTH({column}) > 0 AND SUBSTR({column}, 1, 1) NOT GLOB '[0-9]' \
             AND LOWER(SUBSTR({column}, 1, 1)) NOT GLOB '[a-z]'"
        ),
        letter if letter.len() == 1 && letter.as_bytes()[0].is_ascii_alphabetic() => {
            params.push(Value::Text(letter.to_ascii_lowercase()));
            format!("LOWER(SUBSTR({column}, 1, 1)) = ?")
        }
        _ => return None,
    };
    Some(crate::filter::SqlFragment { sql, params })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_the_from_beatles() {
        let key = sort_key_for_display_name("The Beatles", DEFAULT_IGNORED_ARTICLES);
        assert_eq!(key, "beatles");
    }

    #[test]
    fn strips_the_from_kinks() {
        let key = sort_key_for_display_name("The Kinks", DEFAULT_IGNORED_ARTICLES);
        assert_eq!(key, "kinks");
    }

    #[test]
    fn leaves_non_article_names() {
        assert_eq!(
            sort_key_for_display_name("Adele", DEFAULT_IGNORED_ARTICLES),
            "adele"
        );
    }

    #[test]
    fn custom_ignored_articles() {
        assert_eq!(sort_key_for_display_name("The Beatles", "The"), "beatles");
    }

    #[test]
    fn does_not_panic_when_article_prefix_aligns_with_multibyte_rune() {
        // Regression: byte slice `trimmed[..prefix.len()]` panicked on "Elə…"
        // when probing the "El " ignored article (ə spans bytes 2..4).
        let key = sort_key_for_display_name("Eləmir", DEFAULT_IGNORED_ARTICLES);
        assert_eq!(key, "eləmir");
    }

    #[test]
    fn does_not_panic_on_cjk_multi_artist_credit_string() {
        // Discord report (Asra): sync panicked on FromSoftware OST composer list
        // when probing the 4-byte "The " article prefix against 北村友香…
        let name = "北村友香, 齋藤司, 桜庭統 & 鈴木伸嘉";
        let key = sort_key_for_display_name(name, DEFAULT_IGNORED_ARTICLES);
        assert_eq!(key, name.to_lowercase());
    }
}
