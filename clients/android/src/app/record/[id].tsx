import { useLocalSearchParams } from 'expo-router';
import { RecordScreen } from '../../records/record-screen';

export default function RecordRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <RecordScreen id={id} />;
}
