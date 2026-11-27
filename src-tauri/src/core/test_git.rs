use std::process::Command;

/// Keep synthetic Git subprocesses independent of the user's settings.
pub(super) fn isolate_config(cmd: &mut Command) {
    let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
    cmd.env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", null)
        .env("GIT_ATTR_NOSYSTEM", "1")
        .env_remove("GIT_CONFIG")
        .env_remove("GIT_CONFIG_COUNT")
        .env_remove("GIT_CONFIG_PARAMETERS")
        .env_remove("GIT_TEMPLATE_DIR")
        .args(["-c", "user.useConfigOnly=true", "-c", &format!("core.attributesFile={null}"), "-c", &format!("core.excludesFile={null}")]);
}
