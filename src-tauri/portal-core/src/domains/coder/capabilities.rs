//! What the Portal engine offers (see `agents::backend::ProviderCapabilities`).

use crate::domains::agents::backend::{PermissionModeOption, ProviderCapabilities};

/// `permission_modes` ids are `PermissionMode`'s wire names.
pub fn portal() -> ProviderCapabilities {
    ProviderCapabilities {
        agent_modes: true,
        permission_modes: vec![
            PermissionModeOption::new("review", "Review", "Prompt before mutating actions", false),
            PermissionModeOption::new(
                "auto-accept-all",
                "Auto",
                "Run allowed actions automatically",
                true,
            ),
        ],
        model_switch: true,
        queue: true,
        context_usage: true,
        agent_changes: true,
        edit_rerun: true,
        retry: true,
        sub_agents: true,
        remember_rule: true,
        ..ProviderCapabilities::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::coder::types::PermissionMode;

    #[test]
    fn permission_modes_are_the_engines_default_first() {
        let modes: Vec<PermissionMode> = portal()
            .permission_modes
            .iter()
            .map(|m| serde_json::from_value(m.id.clone().into()).unwrap())
            .collect();
        assert_eq!(modes, [PermissionMode::Review, PermissionMode::AutoAcceptAll]);
        assert_eq!(modes[0], PermissionMode::default());
        let caps = portal();
        assert!(caps.agent_changes && caps.model_switch && !caps.cost && !caps.timeline);
    }
}
