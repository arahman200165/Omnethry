import { useLocalSearchParams } from 'expo-router';
import { ViewerScreen } from '../../files/viewer-screen';

export default function FileRoute() {
  const { id, record } = useLocalSearchParams<{ id: string; record: string }>();
  return <ViewerScreen id={id} recordId={record} />;
}
