from types import SimpleNamespace
from app.estimation import build_bias_profiles, calibrate_plan

def task(owner, kind, estimate, actual):
    return SimpleNamespace(owner=owner, task_type=kind, estimate_days=estimate, actual_days=actual)

def test_bias_profile_detects_repeated_underestimate():
    history = [task("Aarav", "Frontend", 2, 4), task("Aarav", "Frontend", 2, 4), task("Aarav", "Frontend", 3, 6)]
    profiles = build_bias_profiles(history)
    assert profiles[("Aarav", "frontend")] == 2.0

def test_plan_memory_off_keeps_original_estimate():
    history = [task("Aarav", "Frontend", 2, 4)] * 3
    plan = [{"title": "UI", "owner": "Aarav", "task_type": "Frontend", "estimate_days": 3}]
    result = calibrate_plan(plan, history, memory_enabled=False)
    assert result["tasks"][0]["adjusted_estimate_days"] == 3
    assert result["overage_percent"] == 0

def test_plan_memory_on_adjusts_estimate():
    history = [task("Aarav", "Frontend", 2, 4), task("Aarav", "Frontend", 2, 4), task("Aarav", "Frontend", 2, 4)]
    plan = [{"title": "UI", "owner": "Aarav", "task_type": "Frontend", "estimate_days": 3}]
    result = calibrate_plan(plan, history, memory_enabled=True)
    assert result["tasks"][0]["adjusted_estimate_days"] == 6
    assert result["overage_percent"] == 100

def test_no_history_does_not_change_estimate():
    plan = [{"title": "New work", "owner": "Unknown", "task_type": "Research", "estimate_days": 2}]
    result = calibrate_plan(plan, [], memory_enabled=True)
    assert result["tasks"][0]["adjusted_estimate_days"] == 2

def test_zero_plan_safe():
    result = calibrate_plan([], [], memory_enabled=True)
    assert result["overage_percent"] == 0
