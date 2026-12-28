import { useLocalSearchParams } from 'expo-router';
import { shielded } from '../../device/shielded';
import { ViewerScreen } from '../../files/viewer-screen';

export default shielded(function FileRoute() {
  const { id, record } = useLocalSearchParams<{ id: string; record: string }>();
  return <ViewerScreen id={id} recordId={record} />;
});
