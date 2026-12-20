import assert from 'node:assert/strict';
import test from 'node:test';
import {LECTURE_MARKER,lectureFrameSchema,readLectureReply} from '../src/core/experimental-lecture';
const probe={title:'Transport probe',summary:'Schema-only diagnostic.',html:'<svg></svg>',css:'',
  js:"window.test='<http://www.w3.org/2000/svg>'; window.other='<https://example.invalid/resource>';",cues:['Diagnostic.']};
test('Slack link formatting is repaired only for the SVG namespace',()=>{
  const wire=(v:unknown)=>LECTURE_MARKER+'\n'+JSON.stringify(v);
  const result=readLectureReply(wire(probe));
  assert.equal(result?.js,"window.test='http://www.w3.org/2000/svg'; window.other='<https://example.invalid/resource>';");
  assert.equal(readLectureReply(wire({...probe,js:'</script>'})),undefined);
  assert.equal(readLectureReply(wire({...probe,cues:[]})),undefined);
  assert.equal(readLectureReply(wire({...probe,css:'</style>'})),undefined);
});
test('the guest frame API accepts only bounded numeric playback state',()=>{
  assert.equal(lectureFrameSchema.safeParse({cue:0,seconds:2,duration:7,progress:.2,static:false}).success,true);
  assert.equal(lectureFrameSchema.safeParse({cue:0,seconds:2,progress:.2,static:false,js:'ignored'}).success,false);
  assert.equal(lectureFrameSchema.safeParse({cue:99,seconds:2,progress:.2,static:false}).success,false);
});