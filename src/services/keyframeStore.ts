import * as FileSystem from 'expo-file-system/legacy';
import {createKeyframeRepository} from '../core/keyframeRepository';
export type {FrameDescription, KeyframeRecord} from '../core/keyframeRepository';

export const {loadKeyframes, saveKeyframe, updateDescription, discardReceivedPhoto, deleteKeyframe} =
  createKeyframeRepository(FileSystem, `${FileSystem.documentDirectory}mentra-keyframes/`);
