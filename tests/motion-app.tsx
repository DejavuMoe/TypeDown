// What the tests open to read a motion on its way: `viewStyle` tells where a view ends up, not where it is.
import { Text, View, mount, signal } from 'nsh'
import { pageTurn } from '../src/motion'

const page = pageTurn(), told = signal('')
const tell = async () => { const [ink, way] = await Promise.all([page.style.opacity.getValue(),
  page.style.transform[0].translateY.getValue()]); told.set(`at ${ink} ${way}`) }
const steps = { down: [1], up: [-1], none: [0], held: [1, 1], tell: [] }
mount(() => <View class="gap-2 p-4">
  <View testID="page" class="h-10" style={page.style} />
  {Object.entries(steps).map(([id, sides]) => <View testID={id} role="button" class="h-8"
    onPress={() => { told.set(''); sides.forEach(page.turn); void tell() }}><Text>{id}</Text></View>)}
  <Text>{told()}</Text>
</View>)
