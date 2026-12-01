import { useMemo, useState, type ReactNode } from 'react';
import type { CollectionDesktopTaskDefinition } from './desktop-task-catalog';

// Groups a dataset by the provider prefix of its catalog name ("Google Ads — Conversion-Date Performance" → "Google Ads").
export const datasetGroupLabel = (task: CollectionDesktopTaskDefinition): string => task.task_name.split(' — ')[0];

export interface PresetDatasetPickerProps {
  tasks: readonly CollectionDesktopTaskDefinition[];
  isSelected: (task: CollectionDesktopTaskDefinition) => boolean;
  onToggle: (task: CollectionDesktopTaskDefinition, checked: boolean) => void;
  activeTaskId?: string | null;
  onConfigure?: (task: CollectionDesktopTaskDefinition) => void;
  statusFor?: (task: CollectionDesktopTaskDefinition) => ReactNode;
  disabled?: boolean;
}

// Searchable, collapsible dataset discovery: groups stay closed until they hold a selection or match the search.
export function PresetDatasetPicker({
  tasks, isSelected, onToggle, activeTaskId = null, onConfigure, statusFor, disabled = false,
}: PresetDatasetPickerProps) {
  const [query, setQuery] = useState('');
  const [openOverride, setOpenOverride] = useState<Record<string, boolean>>({});
  const groups = useMemo(() => {
    const byLabel = new Map<string, CollectionDesktopTaskDefinition[]>();
    for (const task of tasks) {
      const label = datasetGroupLabel(task);
      byLabel.set(label, [...(byLabel.get(label) ?? []), task]);
    }
    return [...byLabel.entries()].map(([label, groupTasks]) => ({ label, tasks: groupTasks }));
  }, [tasks]);
  const needle = query.trim().toLowerCase();
  const matches = (task: CollectionDesktopTaskDefinition) => needle === '' || task.task_name.toLowerCase().includes(needle);

  return (
    <div className="rr-picker" data-testid="dataset-picker">
      <input
        className="rr-picker-search"
        type="search"
        aria-label="Search datasets"
        placeholder="Search datasets"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {groups.map((group) => {
        const visible = group.tasks.filter(matches);
        if (visible.length === 0) return null;
        const selectedCount = group.tasks.filter(isSelected).length;
        const open = needle !== '' || (openOverride[group.label] ?? selectedCount > 0);
        return (
          <div className="rr-picker-group" key={group.label}>
            <button
              type="button"
              className="rr-picker-group-head"
              aria-expanded={open}
              onClick={() => setOpenOverride((current) => ({ ...current, [group.label]: !open }))}
            >
              <span>{open ? '▾' : '▸'} {group.label}</span>
              <small>{selectedCount > 0 ? `${selectedCount} selected · ` : ''}{group.tasks.length}</small>
            </button>
            {open && visible.map((task) => {
              const checked = isSelected(task);
              return (
                <div className={`rr-picker-row${activeTaskId === task.task_id ? ' is-active' : ''}`} key={task.task_id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={(event) => onToggle(task, event.target.checked)}
                    />
                    <span>{task.task_name}</span>
                    {checked && statusFor?.(task)}
                  </label>
                  {checked && onConfigure && (
                    <button
                      type="button"
                      className="rr-link-action"
                      aria-label={`Configure ${task.task_name}`}
                      aria-pressed={activeTaskId === task.task_id}
                      onClick={() => onConfigure(task)}
                    >
                      {activeTaskId === task.task_id ? 'Editing' : 'Configure'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
      {groups.every((group) => group.tasks.every((task) => !matches(task))) && (
        <p className="rr-picker-empty">No dataset matches “{query}”.</p>
      )}
    </div>
  );
}
