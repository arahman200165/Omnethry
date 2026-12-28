import { useLocalSearchParams } from 'expo-router';
import { shielded } from '../../device/shielded';
import { RecordScreen } from '../../records/record-screen';

export default shielded(function RecordRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <RecordScreen id={id} />;
});
