import * as FileSystem from 'expo-file-system/legacy';
import {createModelSelectionStore} from '../core/modelSelection';

export const modelSelectionStore = createModelSelectionStore(FileSystem, `${FileSystem.documentDirectory}mentra-models/`);
