import { shielded } from '../../device/shielded';
import { LibraryScreen } from '../../records/library-screen';

export default shielded(function Library() {
  return <LibraryScreen />;
});
