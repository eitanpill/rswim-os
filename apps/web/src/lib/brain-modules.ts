/**
 * Brain kinds that modules carry out (lodging's `book_lodging`, the import's questions and follow-ups). The owner approves them on the brain and
 * copilot screens, so the web app registers their handlers as the worker does.
 */
import { registerImportActions } from '@rswim/domain-imports';
import { registerLodgingActions } from '@rswim/domain-lodging';
import { requestOrigin } from './payments';

registerLodgingActions(requestOrigin);
registerImportActions(requestOrigin);
