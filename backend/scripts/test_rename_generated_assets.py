import json
from pathlib import Path
import tempfile
import unittest
from rename_generated_assets import migrate, atomic_json


class MigrationTest(unittest.TestCase):
    def test_atomic_json_preserves_file_access(self):
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'metadata.json'
            path.write_text('{}')
            path.chmod(0o640)
            before=path.stat()
            atomic_json(path,dict(test=True))
            after=path.stat()
            self.assertEqual((before.st_uid,before.st_gid,before.st_mode),(after.st_uid,after.st_gid,after.st_mode))
            self.assertEqual(json.loads(path.read_text()),dict(test=True))

    def test_names_owners_references_collisions_and_idempotency(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            assets, workflows = root / 'assets', root / 'workflow'
            assets.mkdir(); workflows.mkdir()
            meta = {}
            def put(owner, ident, name):
                base = assets if owner == 1 else assets / '.users' / str(owner)
                rel = '工作流产物/' + name
                target = base / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(ident.encode())
                key = rel if owner == 1 else f'{owner}|{rel}'
                meta[key] = dict(id=ident, ownerId=owner, tags=['保留'])
            put(1, 'a', '生成图片.png')
            put(1, 'b', '生成图片 (2).png')
            put(1, 'v', '镜头-rn_old.mp4')
            put(2, 'foreign', '生成图片.png')
            put(1, 'upload', '云天宗山门.png')
            (assets / '.assets-meta.json').write_text(json.dumps(meta))
            attachments = [dict(assetId=i, name='生成图片.png') for i in ('a', 'b')]
            node = dict(id='image', role='image', title='云天宗山门', attachments=attachments[:1], imageHistory=[dict(source='generated', attachment=a) for a in attachments])
            video = dict(id='video', role='video', title='镜头', resultHistory=[dict(state=dict(outputAssetId='v',output='【视频产物】已生成并存入资产库「工作流产物/镜头-rn_old.mp4」'))])
            # A foreign user's reference cannot rename another owner's asset.
            ref = dict(id='ref',role='image',title='不能改名',imageHistory=[dict(source='generated',attachment=dict(assetId='foreign',name='foreign.png'))])
            doc = dict(ownerId=1, workflow=dict(id='wf_test',nodes=[node,video,ref],edges=[]))
            doc_path=workflows/'wf_test.json'; doc_path.write_text(json.dumps(doc))
            example=workflows/'example-canvas.json'; example.write_text(json.dumps(dict(sourceUserId=1,detail=doc)))
            old=doc_path.read_bytes()
            dry=migrate(root)
            self.assertEqual(dry['renamed'],3)
            self.assertEqual(dry['skipped'],dict(missing_assets=1))
            self.assertEqual(doc_path.read_bytes(),old)
            result=migrate(root,True)
            self.assertEqual(result['renamed'],3)
            updated=json.loads(doc_path.read_text())['workflow']['nodes']
            self.assertEqual(updated[0]['imageHistory'][0]['attachment']['name'],'云天宗山门 (2).png')
            self.assertEqual(updated[0]['attachments'][0]['name'],'云天宗山门 (2).png')
            self.assertEqual(updated[0]['imageHistory'][1]['attachment']['name'],'云天宗山门 (3).png')
            self.assertIn('镜头.mp4',updated[1]['resultHistory'][0]['state']['output'])
            self.assertEqual((assets/'工作流产物/云天宗山门 (2).png').read_bytes(),b'a')
            self.assertEqual((assets/'.users/2/工作流产物/生成图片.png').read_bytes(),b'foreign')
            self.assertEqual((assets/'工作流产物/云天宗山门.png').read_bytes(),b'upload')
            self.assertEqual(migrate(root)['renamed'],0)
            self.assertEqual(migrate(root)['updated_documents'],0)
            self.assertEqual(json.loads((assets/'.assets-meta.json').read_text())['工作流产物/云天宗山门 (2).png']['id'],'a')

    def test_conflicting_titles_are_not_guessed(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); (root/'assets').mkdir(); (root/'workflow').mkdir()
            (root/'assets/old.png').write_bytes(b'original')
            (root/'assets/.assets-meta.json').write_text(json.dumps({'old.png':dict(id='a',ownerId=1)}))
            nodes=[dict(id=str(i),role='image',title=title,imageHistory=[dict(source='generated',attachment=dict(assetId='a',name='old.png'))]) for i,title in enumerate(['甲','乙'])]
            (root/'workflow/wf_test.json').write_text(json.dumps(dict(ownerId=1,workflow=dict(id='wf_test',nodes=nodes))))
            result=migrate(root,True)
            self.assertEqual(result['renamed'],0)
            self.assertEqual(result['skipped'],dict(ambiguous_titles=1))
            self.assertEqual((root/'assets/old.png').read_bytes(),b'original')


if __name__ == '__main__':
    unittest.main()
