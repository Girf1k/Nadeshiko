export type AddQuickAction = 'menu' | 'anki-last' | 'anki-search' | 'collection-last';

const ADD_QUICK_ACTION_KEY = 'nd-add-quick-action';

const VALID_ACTIONS = new Set<AddQuickAction>(['menu', 'anki-last', 'anki-search', 'collection-last']);

/** Whether the persisted choice has been read back from localStorage yet. */
let restored = false;

function isAddQuickAction(value: unknown): value is AddQuickAction {
  return typeof value === 'string' && VALID_ACTIONS.has(value as AddQuickAction);
}

/**
 * Shared preference for the primary click on the segment "Add" button.
 *
 * Defaults to `'menu'` so the toolbar behaves as a normal dropdown until the
 * reader opts into a 1-click action from the customize modal.
 */
export function useAddQuickAction() {
  const quickAction = useState<AddQuickAction>('nd-add-quick-action', () => 'menu');

  const restoreQuickAction = () => {
    if (!import.meta.client || restored) return;
    restored = true;

    try {
      const stored = localStorage.getItem(ADD_QUICK_ACTION_KEY);
      if (isAddQuickAction(stored)) {
        quickAction.value = stored;
      }
    } catch {
      // Blocked storage (private browsing / sandboxed iframe): stay on default.
    }
  };

  const setQuickAction = (action: AddQuickAction) => {
    if (!isAddQuickAction(action)) return;
    quickAction.value = action;

    if (!import.meta.client) return;
    try {
      if (action === 'menu') {
        localStorage.removeItem(ADD_QUICK_ACTION_KEY);
      } else {
        localStorage.setItem(ADD_QUICK_ACTION_KEY, action);
      }
    } catch {
      // Keep the in-memory selection even if storage is unavailable.
    }
  };

  return { quickAction, restoreQuickAction, setQuickAction };
}

/** Reset module-level restore guard between unit tests. */
export function _resetAddQuickActionRestoreForTest() {
  restored = false;
}
