export type ChecklistItem = {
  id: string;
  taskTitle: string;
  isCompleted: boolean;
};

export function appendChecklistItem(
  items: ChecklistItem[],
  taskTitle: string,
  id: string,
): ChecklistItem[] {
  const normalizedTitle = taskTitle.trim();
  if (!normalizedTitle) return items;
  return [...items, { id, taskTitle: normalizedTitle, isCompleted: false }];
}

export function toggleChecklistItem(
  items: ChecklistItem[],
  itemId: string,
): ChecklistItem[] {
  return items.map((item) => item.id === itemId
    ? { ...item, isCompleted: !item.isCompleted }
    : item);
}

export function removeChecklistItem(
  items: ChecklistItem[],
  itemId: string,
): ChecklistItem[] {
  return items.filter((item) => item.id !== itemId);
}

export function getChecklistProgress(items: ChecklistItem[]): {
  completed: number;
  total: number;
} {
  return {
    completed: items.filter((item) => item.isCompleted).length,
    total: items.length,
  };
}
