# Portal Desktop Documentation

Welcome to the Portal Desktop documentation. This directory contains all project documentation organized by category.

## 📚 Documentation Structure

### [Getting Started](./getting-started/)

Essential guides for setting up and using Portal Desktop:

- **[Installation Guide](./getting-started/INSTALLATION.md)** - Cross-platform installation instructions
- **[Updates Setup](./getting-started/UPDATES_SETUP.md)** - Auto-update configuration guide

### [Security](./security/)

Security documentation, audits, and best practices:

- **[Security Audit Report](./security/SECURITY_AUDIT_REPORT.md)** - Comprehensive security audit findings
- **[Security Fixes Applied](./security/SECURITY_FIXES_APPLIED.md)** - List of security fixes and improvements
- **[Production Security Review](./security/PRODUCTION_SECURITY_REVIEW.md)** - Pre-production security checklist
- **[Database Security](./security/DATABASE_SECURITY.md)** - Database security measures and best practices
- **[Tauri Key Management](./security/TAURI_KEY_MANAGEMENT.md)** - Signing key management and recovery procedures

### [Architecture decisions](./architecture/)

Why things are built the way they are. Each says whether it is proposed or accepted:

- **[ADR-0001: Browser support](./architecture/adr-0001-browser-support.md)** - How the UI runs in a browser without faking Tauri: the backend client, ports and secrets, and the call contract

### [Development](./development/)

Architecture, patterns, and development guides:

- **[Complete Project Blueprint](./development/COMPLETE_PROJECT_BLUEPRINT.md)** - Overall project architecture and structure
- **[Svelte Patterns Review](./development/SVELTE_PATTERNS_REVIEW.md)** - Svelte 5 patterns and best practices
- **[Frontend Data Structure Fix](./development/FRONTEND_DATA_STRUCTURE_FIX.md)** - Frontend data structure improvements
- **[SDK Manager Improvements](./development/SDK_MANAGER_IMPROVEMENTS.md)** - SDK manager enhancements
- **[Theming Improvements](./development/THEMING_IMPROVEMENTS.md)** - Theme system documentation

### [Status](./status/)

Project status and release information:

- **[Progress Report](./status/PROGRESS_REPORT.md)** - Development progress and completed tasks
- **[Cloud Status](./status/CLOUD_STATUS.md)** - Cloud integration status
- **[Release Notes](./status/RELEASE_NOTES.md)** - Version history and changelog

### [Internal](./internal/)

Internal planning and development notes:

- **[Development Plan](./internal/plan.md)** - Current development roadmap
- **[JIRA Task Generator Plan](./internal/jira-task-generator-plan.md)** - Task generation planning

## 🚀 Quick Links

- **Main README**: [../README.md](../README.md)
- **Installation**: [Getting Started](./getting-started/INSTALLATION.md)
- **Security**: [Security Documentation](./security/)
- **Architecture**: [Complete Project Blueprint](./development/COMPLETE_PROJECT_BLUEPRINT.md)

## 📝 Contributing

When adding new documentation:

1. Place it in the appropriate category directory
2. Update this README with a link
3. Follow the existing documentation style
4. Include a brief description

## 🔍 Finding Documentation

- **New to the project?** Start with [Getting Started](./getting-started/)
- **Security concerns?** Check [Security](./security/)
- **Understanding architecture?** Read [Development](./development/)
- **Current status?** See [Status](./status/)
