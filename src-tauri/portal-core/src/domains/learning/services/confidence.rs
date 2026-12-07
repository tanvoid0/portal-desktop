//! How much a learned pattern is worth trusting, as one number.
//!
//! Spec: `docs/development/INSTINCT_LIFECYCLE_PLAN.md` §4. Deliberately a pure
//! function with no database and no clock, so `cargo test` covers the arithmetic
//! that decides whether the project-create form prefills a value.
//!
//! The shape of it: an acceptance ratio under a Laplace prior, scaled down while
//! there are few observations, and scaled down again as the pattern goes unseen.
//! The old `success_rate` started at `1.0`, which read as certainty off no
//! evidence at all; the prior is what replaces that with 0.5.

/// Observations at which the support factor reaches full weight.
pub const OBSERVATIONS_FOR_FULL_SUPPORT: f64 = 5.0;
/// Days for the decay factor to halve.
pub const DECAY_HALF_LIFE_DAYS: f64 = 90.0;
/// No pattern ever reads as worthless: retirement is a status, not a zero.
pub const CONFIDENCE_FLOOR: f64 = 0.3;
/// No pattern ever reads as certain either.
pub const CONFIDENCE_CEIL: f64 = 0.95;

/// Observations that move a `pending` pattern to `active` without an explicit
/// accept (spec §5).
pub const OBSERVATIONS_TO_ACTIVATE: i32 = 3;
/// How long a `pending` pattern has to recur before it is eligible for prune.
pub const PENDING_TTL_DAYS: i64 = 30;
/// Confidence at which an `active` pattern is retired after a rejection. Below
/// the `Tentative` boundary, so a retired pattern was already out of the
/// prefill and suggest paths before the status caught up.
pub const RETIRE_BELOW: f64 = 0.35;

/// Band boundaries. `band()` is the only thing that should read these.
const TENTATIVE_BELOW: f64 = 0.4;
const SUGGEST_BELOW: f64 = 0.6;
const PREFILL_BELOW: f64 = 0.8;

/// What a confidence number is allowed to do, per spec §4.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Band {
    /// Stored, never prefilled, never shown outside the dashboard.
    Tentative,
    /// Offered with a visible "learned" marker the user can reject.
    Suggest,
    /// Today's project-create behaviour.
    Prefill,
    /// Prefill, and eligible for promotion to global.
    Settled,
}

impl Band {
    /// Whether a pattern in this band may fill a form field in before the user
    /// has looked at it.
    pub fn may_prefill(self) -> bool {
        matches!(self, Band::Prefill | Band::Settled)
    }

    /// Whether a pattern in this band may be put forward for promotion to
    /// global scope. Promotion also needs 2+ projects, which is not a property
    /// of one row — see the maintenance loop.
    pub fn may_promote(self) -> bool {
        matches!(self, Band::Settled)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Band::Tentative => "tentative",
            Band::Suggest => "suggest",
            Band::Prefill => "prefill",
            Band::Settled => "settled",
        }
    }
}

/// The band a confidence falls in.
pub fn band(confidence: f64) -> Band {
    if confidence < TENTATIVE_BELOW {
        Band::Tentative
    } else if confidence < SUGGEST_BELOW {
        Band::Suggest
    } else if confidence < PREFILL_BELOW {
        Band::Prefill
    } else {
        Band::Settled
    }
}

/// Confidence in a pattern, in `[CONFIDENCE_FLOOR, CONFIDENCE_CEIL]`.
///
/// `days_since_observed` is clamped at 0: a database restored from the cloud can
/// carry timestamps ahead of the local clock, and a negative age would otherwise
/// read as *more* confident than fresh.
pub fn confidence(observed: i64, applied: i64, accepted: i64, days_since_observed: f64) -> f64 {
    // Laplace prior at 0.5 with weight 2: one rejection on a fresh pattern drops
    // it to ~0.33, and zero evidence sits at 0.5 rather than at 1.0.
    let base = (accepted.max(0) as f64 + 1.0) / (applied.max(0) as f64 + 2.0);

    // Support: a single accept still counts, but five observations are worth
    // more than one.
    let support = 0.6 + 0.4 * (observed.max(0) as f64 / OBSERVATIONS_FOR_FULL_SUPPORT).min(1.0);

    // Decay: never more than halves, so an old pattern becomes quiet, not wrong.
    let days = if days_since_observed.is_finite() {
        days_since_observed.max(0.0)
    } else {
        0.0
    };
    let decay = 0.5f64.max(0.5f64.powf(days / DECAY_HALF_LIFE_DAYS));

    (base * support * decay).clamp(CONFIDENCE_FLOOR, CONFIDENCE_CEIL)
}

/// `frequency` and `success_rate` are kept on the row as derived mirrors, so
/// every existing reader (`get_all_patterns`, `get_suggestions`, the dashboard)
/// goes on working while the new fields are wired up. Zero offers is the old
/// default of `1.0`, not a division by zero.
pub fn mirrored_success_rate(applied: i64, accepted: i64) -> f64 {
    if applied <= 0 {
        return 1.0;
    }
    (accepted.max(0) as f64 / applied as f64).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Floats compared to the 4th decimal: these are display-and-threshold
    /// numbers, not money.
    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-4
    }

    #[test]
    fn no_evidence_is_half_not_certain() {
        // The old success_rate default was 1.0 off zero observations. The whole
        // point of the prior is that this number is not that: the ratio starts
        // at half, and with no observations to support it the row lands on the
        // floor and stays out of every path but the dashboard.
        let c = confidence(0, 0, 0, 0.0);
        assert!(close(c, 0.5 * 0.6), "got {c}");
        assert!(close(c, CONFIDENCE_FLOOR), "got {c}");
        assert_eq!(band(c), Band::Tentative);
        assert!(!band(c).may_prefill());

        // One sighting and nothing offered yet is still tentative — which is
        // what a row created by `create_scoped` looks like.
        assert_eq!(band(confidence(1, 0, 0, 0.0)), Band::Tentative);
    }

    #[test]
    fn one_rejection_on_a_fresh_pattern_drops_it_to_the_floor() {
        // base = 1/3, support = 0.6 + 0.4*(1/5) = 0.68 -> 0.2267, floored.
        let c = confidence(1, 1, 0, 0.0);
        assert!(close(c, CONFIDENCE_FLOOR), "got {c}");
        assert_eq!(band(c), Band::Tentative);
        assert!(!band(c).may_prefill());
    }

    #[test]
    fn a_consistently_accepted_pattern_reaches_prefill_then_settles() {
        // Five offers all kept, seen five times: base = 6/7, support = 1.0.
        let settled = confidence(5, 5, 5, 0.0);
        assert!(close(settled, 6.0 / 7.0), "got {settled}");
        assert_eq!(band(settled), Band::Settled);
        assert!(band(settled).may_promote());

        // Two offers kept is enough to prefill, not enough to go global.
        let prefill = confidence(3, 2, 2, 0.0);
        assert_eq!(band(prefill), Band::Prefill);
        assert!(band(prefill).may_prefill());
        assert!(!band(prefill).may_promote());
    }

    #[test]
    fn never_exceeds_the_ceiling() {
        let c = confidence(10_000, 10_000, 10_000, 0.0);
        assert!(close(c, CONFIDENCE_CEIL), "got {c}");
    }

    #[test]
    fn decay_halves_at_the_half_life_and_no_further() {
        let fresh = confidence(5, 5, 5, 0.0);
        let half_life = confidence(5, 5, 5, DECAY_HALF_LIFE_DAYS);
        let ancient = confidence(5, 5, 5, DECAY_HALF_LIFE_DAYS * 40.0);

        assert!(close(half_life, fresh * 0.5), "got {half_life}");
        // Never more than halves: an old pattern is quiet, not wrong.
        assert!(close(ancient, fresh * 0.5), "got {ancient}");
        assert!(half_life < fresh);
    }

    #[test]
    fn a_restored_clock_ahead_of_local_time_does_not_inflate_confidence() {
        // Negative age would make the decay factor > 1 without the clamp.
        let fresh = confidence(5, 5, 5, 0.0);
        assert!(close(confidence(5, 5, 5, -500.0), fresh));
        assert!(close(confidence(5, 5, 5, f64::NAN), fresh));
        assert!(close(confidence(5, 5, 5, f64::NEG_INFINITY), fresh));
    }

    #[test]
    fn negative_counters_cannot_push_confidence_out_of_range() {
        for c in [
            confidence(-5, -5, -5, 0.0),
            confidence(0, -1, 3, 0.0),
            confidence(-1, 10, -10, 10.0),
        ] {
            assert!(
                (CONFIDENCE_FLOOR..=CONFIDENCE_CEIL).contains(&c),
                "out of range: {c}"
            );
        }
    }

    #[test]
    fn bands_cover_the_whole_range_in_order() {
        assert_eq!(band(0.0), Band::Tentative);
        assert_eq!(band(0.39), Band::Tentative);
        assert_eq!(band(0.4), Band::Suggest);
        assert_eq!(band(0.59), Band::Suggest);
        assert_eq!(band(0.6), Band::Prefill);
        assert_eq!(band(0.79), Band::Prefill);
        assert_eq!(band(0.8), Band::Settled);
        assert_eq!(band(1.0), Band::Settled);
    }

    #[test]
    fn mirrored_success_rate_matches_the_old_default_when_never_offered() {
        assert!(close(mirrored_success_rate(0, 0), 1.0));
        assert!(close(mirrored_success_rate(4, 3), 0.75));
        assert!(close(mirrored_success_rate(2, 5), 1.0));
    }
}
