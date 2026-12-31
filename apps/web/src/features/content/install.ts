import { registerCanvasSlot } from '../canvas/slots.js';
import { ContentEditor } from './content-editor.js';
import './content.css';
import { MaterialPanel } from './material-panel.js';
import { RelationPanel } from './relation-panel.js';

registerCanvasSlot('contentEditor', ContentEditor);
registerCanvasSlot('materialPanel', MaterialPanel);
registerCanvasSlot('relationPanel', RelationPanel);
