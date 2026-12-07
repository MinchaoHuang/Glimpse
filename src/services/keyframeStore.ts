import * as FileSystem from 'expo-file-system/legacy';
import {createKeyframeRepository} from '../core/keyframeRepository';
export type {FrameDescription, KeyframeRecord} from '../core/keyframeRepository';

export const KEYFRAME_ROOT = `${FileSystem.documentDirectory}mentra-keyframes/`;

export const {loadKeyframes, saveKeyframe, updateDescription, discardReceivedPhoto, deleteKeyframe} =
  createKeyframeRepository(FileSystem, KEYFRAME_ROOT);
