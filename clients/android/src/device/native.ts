/** The one door to the native module, so that tests can stand in for it. */
export {
  default as native,
  type OmnethryNative,
  type SharedText,
  type StagedFile,
  type StreamEvent,
} from '../../modules/omnethry-native';
