//! The two tables of `m20261211_000060_create_fanout_tables`.

pub mod fanout_group {
    use sea_orm::entity::prelude::*;
    use serde::{Deserialize, Serialize};

    #[derive(Clone, Debug, PartialEq, DeriveEntityModel, Eq, Serialize, Deserialize)]
    #[sea_orm(table_name = "fanout_groups")]
    pub struct Model {
        #[sea_orm(primary_key, auto_increment = false)]
        pub id: String,
        pub repo_root: String,
        pub prompt: String,
        /// What the user asked the copies to start from (`HEAD`, a branch, a commit).
        pub base_ref: String,
        /// The commit that was, which every copy was made from.
        pub base_sha: String,
        /// Paths with uncommitted changes in the repository when it started: none of them
        /// are in the copies.
        pub dirty_files: i32,
        pub created_at: String,
    }

    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}

    impl ActiveModelBehavior for ActiveModel {}
}

pub mod fanout_member {
    use sea_orm::entity::prelude::*;
    use serde::{Deserialize, Serialize};

    #[derive(Clone, Debug, PartialEq, DeriveEntityModel, Eq, Serialize, Deserialize)]
    #[sea_orm(table_name = "fanout_members")]
    pub struct Model {
        #[sea_orm(primary_key, auto_increment = false)]
        pub id: String,
        pub group_id: String,
        pub position: i32,
        pub backend_id: String,
        pub model: Option<String>,
        pub branch: String,
        pub worktree_path: String,
        /// The agent session (= thread) id, once the run has started.
        pub session_id: Option<String>,
        /// `starting | active | kept | discarding`.
        pub state: String,
        /// Why the last discard stopped, while `state` is `discarding`.
        pub error: Option<String>,
    }

    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}

    impl ActiveModelBehavior for ActiveModel {}
}
