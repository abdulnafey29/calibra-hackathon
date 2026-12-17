"""Pure person-day calculations shared by planning and chronological evaluation."""
from collections import defaultdict
from decimal import Decimal
from statistics import median

TASK_FIELDS = (
    "id", "sprint_id", "title", "owner", "task_type", "estimate_days",
    "actual_days", "slip_reason", "status",
)
LIMITATION = (
    "In the supplied historical data each owner appears in only one category. "
    "Owner and category effects cannot be identified independently. "
    "Confidence describes sample size only."
)


def task_record(task):
    return {field: getattr(task, field) for field in TASK_FIELDS}


def group_history(tasks):
    groups = defaultdict(list)
    for task in tasks:
        if (getattr(task, "status", "completed") == "completed"
                and task.estimate_days > 0 and task.actual_days and task.actual_days > 0):
            groups[task.owner, task.task_type.casefold()].append(task)
    for records in groups.values():
        records.sort(key=lambda task: getattr(task, "id", 0))
    return groups


def factor_for(records):
    if len(records) < 2:
        return 1.0
    ratio = median(task.actual_days / task.estimate_days for task in records)
    bounded = min(2.5, max(0.75, ratio))
    return 1.0 + (bounded - 1.0) * min(len(records) / 3.0, 1.0)


def build_bias_profiles(tasks):
    return {key: factor_for(records) for key, records in group_history(tasks).items()}


def profiles(tasks):
    grouped = group_history(tasks)
    owners, categories = defaultdict(list), defaultdict(list)
    for (owner, category), records in grouped.items():
        owners[owner, None].extend(records)
        categories[None, category].extend(records)

    def rows(groups):
        return [
            dict(owner=owner, task_type=kind, factor=round(factor_for(records), 4),
                 sample_count=len(records), task_ids=sorted(t.id for t in records),
                 confidence="Low" if len(records) < 2 else "Medium" if len(records) < 5 else "High")
            for (owner, kind), records in sorted(groups.items())
        ]

    return dict(profiles=rows(grouped), by_owner=rows(owners),
                by_category=rows(categories), limitations=[LIMITATION])


def days_sum(values):
    # Add the displayed decimal values without artificial binary-float overloads.
    return float(sum(Decimal(str(value)) for value in values))


def prediction(raw, records):
    factor = factor_for(records)
    return (raw if factor == 1 else round(raw * factor, 1)), factor


def calibrate_plan(plan_tasks, history, lessons=None, memory_enabled=True):
    groups = group_history(history) if memory_enabled else {}
    rows = []
    for index, item in enumerate(plan_tasks):
        raw = item["estimate_days"]
        records = groups.get((item["owner"], item["task_type"].casefold()), [])
        adjusted, factor = prediction(raw, records)
        if not memory_enabled:
            evidence = "Memory is off. The submitted estimate is used."
        elif len(records) < 2:
            evidence = f"Insufficient evidence: {len(records)} matching completed task(s); two are required."
        else:
            ratio = median(task.actual_days / task.estimate_days for task in records)
            evidence = (f"Median actual-to-estimated effort ratio {ratio:.4f} across "
                        f"{len(records)} matching tasks. Clamp to [0.75, 2.5], then shrink "
                        f"toward 1 with weight min({len(records)}/3, 1). "
                        f"Apply the unrounded factor to {raw:g} person-days.")
        rows.append(dict(input_index=index, title=item["title"], owner=item["owner"],
                         task_type=item["task_type"], raw_estimate_days=raw,
                         adjusted_estimate_days=adjusted, calibration_factor=round(factor, 4),
                         sample_count=len(records), evidence=evidence, history=records,
                         lesson_ids=[], warnings=[]))
    raw_total = days_sum(row["raw_estimate_days"] for row in rows)
    adjusted_total = days_sum(row["adjusted_estimate_days"] for row in rows)
    delta = days_sum([adjusted_total, -raw_total])
    return dict(tasks=rows, raw_total_days=raw_total, adjusted_total_days=adjusted_total,
                overage_percent=round(100 * delta / raw_total, 1) if raw_total else 0.0,
                memory_enabled=memory_enabled)


def loads(rows, capacities, deferred=()):
    workloads = defaultdict(list)
    for row in rows:
        owner = row["owner"]
        workloads[owner].append(0 if row["input_index"] in deferred else row["adjusted_estimate_days"])
    result = []
    for owner, values in sorted(workloads.items()):
        planned = days_sum(values)
        result.append(dict(owner=owner, planned_days=planned, capacity_days=capacities[owner],
                           over_capacity=planned > capacities[owner]))
    return result
