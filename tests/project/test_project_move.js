const assert = require('assert');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const PF = require(path.join(ROOT, 'js/project-file.js'));
const E = require(path.join(ROOT, 'js/editor/project-edit.js'));

const system = `SYSTEM plant
	DEVICE plc1 ON cpu
		RESOURCE res1;
	END_DEVICE;

	DEVICE plc2 ON cpu
		RESOURCE safety;
	END_DEVICE;

	APPLICATION app
		MAP blk TO plc1.res1;
	END_APPLICATION;
END_SYSTEM;
`;
const a = PF.parse(system);
const r1 = E.moveDeviceResource(a, 'plc1', 'res1', 'plc2');
assert(!r1.error, r1.error);
assert(E.resolve(a, ['dres', 'plc2', 'res1']), 'the resource moved to plc2');
assert.strictEqual(E.resolve(a, ['dres', 'plc1', 'res1']), null, 'the resource left plc1');
assert.strictEqual(E.resolve(a, ['map', 'app', 'blk']).device, 'plc2', 'the MAP followed the resource');

const b = PF.parse(system);
const r2 = E.moveApplication(b, 'app', 'plc2', 'safety');
assert(!r2.error, r2.error);
assert.strictEqual(E.resolve(b, ['map', 'app', 'blk']).resource, 'safety');
assert.ok(E.moveApplication(b, 'app', 'plc2', 'nope').error, 'an unknown resource is refused');
console.log('project move: ok');

// A mapped block can be moved to another resource (drag a MAP chip onto another resource).
{
  const c = PF.parse(system);
  assert.strictEqual(E.resolve(c, ['map', 'app', 'blk']).device, 'plc1');
  const r = E.mapBlock(c, 'app', 'blk', 'plc2', 'safety');
  assert(!r.error, r.error);
  const map = E.resolve(c, ['map', 'app', 'blk']);
  assert.strictEqual(map.device, 'plc2');
  assert.strictEqual(map.resource, 'safety');
  console.log('map block to another resource: ok');
}
