"""omnichannel-platform local patch (#314, VENDOR.md): with the Stop review
off, the prompt hook takes no git snapshot (`add -u` on an index copy, which
walks the work tree) and keeps HEAD as the turn baseline instead. Unlike
test_prompt_untracked_snapshot.py these run on Windows too."""
import json
import os

import pytest

from conftest import git, make_repo, run_hook, ups_payload

OLD = "import os\nos.system(cmd)\n"
OFF_SWITCHES = [
    pytest.param({"ENABLE_STOP_REVIEW": "0"}, id="stop-review-off"),
    pytest.param({"ENABLE_CODE_SECURITY_REVIEW": "0"}, id="all-reviews-off"),
]


@pytest.fixture
def env(hook_env):
    """hook_env without the switches a session running the suite may carry."""
    return {k: v for k, v in hook_env.items()
            if k not in ("ENABLE_STOP_REVIEW", "ENABLE_CODE_SECURITY_REVIEW",
                         "CLAUDE_CODE_REMOTE_SESSION_ID")}


def _dirty_repo(tmp_path):
    repo = make_repo(tmp_path / "repo", {"app.py": OLD})
    (repo / "app.py").write_text(OLD + "# edited before the prompt\n")
    return repo


def _state(env, session_id="s1"):
    path = os.path.join(env["SECURITY_WARNINGS_STATE_DIR"],
                        f"security_warnings_state_{session_id}.json")
    with open(path) as f:
        return json.load(f)


def _write_payload(cwd, file_path, content):
    return {
        "session_id": "s1", "hook_event_name": "PostToolUse", "tool_name": "Write",
        "tool_input": {"file_path": str(file_path), "content": content},
        "tool_response": {}, "cwd": str(cwd),
    }


def test_review_on_snapshots_the_dirty_tree(tmp_path, env):
    repo = _dirty_repo(tmp_path)
    rc, _, _ = run_hook(ups_payload(repo), env)
    assert rc == 0
    assert _state(env)["baseline_sha"] != git(repo, "rev-parse", "HEAD").strip()


@pytest.mark.parametrize("off", OFF_SWITCHES)
def test_review_off_keeps_head_as_the_baseline(tmp_path, env, off):
    repo = _dirty_repo(tmp_path)
    rc, _, _ = run_hook(ups_payload(repo), {**env, **off})
    assert rc == 0
    state = _state(env)
    head = git(repo, "rev-parse", "HEAD").strip()
    assert state["baseline_sha"] == head
    assert state["head_at_capture"] == head


@pytest.fixture
def in_process(tmp_path, monkeypatch):
    """The hook module with the Stop review off, isolated like hook_env:
    its own state folder and git config, no remote session."""
    import security_reminder_hook as hook
    state_dir = tmp_path / "state"
    state_dir.mkdir()
    monkeypatch.setenv("SECURITY_WARNINGS_STATE_DIR", str(state_dir))
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", os.devnull)
    monkeypatch.setenv("GIT_CONFIG_SYSTEM", os.devnull)
    for name in ("CLAUDE_CODE_REMOTE_SESSION_ID", "ENABLE_CODE_SECURITY_REVIEW",
                 "CLAUDE_PROJECT_DIR"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(hook, "ENABLE_STOP_REVIEW", False)
    return hook, {"SECURITY_WARNINGS_STATE_DIR": str(state_dir)}


def test_review_off_never_calls_the_snapshot(tmp_path, monkeypatch, in_process):
    hook, env = in_process
    repo = _dirty_repo(tmp_path)
    calls = []
    monkeypatch.setattr(hook, "capture_git_baseline", lambda cwd: calls.append(cwd))
    with pytest.raises(SystemExit):
        hook.handle_user_prompt_submit(ups_payload(repo))
    assert calls == []
    assert _state(env)["baseline_sha"] == git(repo, "rev-parse", "HEAD").strip()


def test_review_off_stores_no_earlier_baseline_failure(tmp_path, monkeypatch, in_process):
    """The snapshot's failure record is reset by the HEAD baseline too, so a
    failure left from an earlier capture in the process is not stored."""
    import diffstate
    hook, env = in_process
    repo = _dirty_repo(tmp_path)
    monkeypatch.setattr(diffstate, "last_baseline_fail", 1)
    monkeypatch.setattr(diffstate, "last_index_entries", 7)
    with pytest.raises(SystemExit):
        hook.handle_user_prompt_submit(ups_payload(repo))
    assert "baseline_fail" not in _state(env)
    assert diffstate.last_index_entries is None


def test_review_off_write_filter_still_knows_what_was_committed(tmp_path, env):
    """A full-file Write that keeps a risky call already in HEAD is not
    reported as new; one that adds a risky call is."""
    repo = _dirty_repo(tmp_path)
    env = {**env, "ENABLE_STOP_REVIEW": "0", "CLAUDE_PROJECT_DIR": str(repo)}
    run_hook(ups_payload(repo), env)

    _rc, out, _ = run_hook(_write_payload(repo, repo / "app.py", OLD + "print('x')\n"), env)
    assert "additionalContext" not in out
    _rc, out, _ = run_hook(_write_payload(
        repo, repo / "app.py", OLD + "import pickle\npickle.loads(data)\n"), env)
    assert "pickle" in out and "os.system" not in out
