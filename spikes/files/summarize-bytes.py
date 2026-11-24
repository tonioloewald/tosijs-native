# Prints the 13 MB transfer measurements from out/<tag>.json (usage: summarize-bytes.py out/ios-bytes.json)
import json, sys
r = json.load(open(sys.argv[1]))['bytes']
print('bytes', r['bytes'], 'Uint8Array.toBase64:', r['nativeBase64'])
def col(f): return [f(x) for x in r['runs']]
def mem(k): return ['app +%s web +%s' % (x[k]['appSpikeMB'], x[k]['webSpikeMB']) for x in r['runs']]
print('A write base64: encode ms', col(lambda x: x['b64EncodeMs']), 'call ms', col(lambda x: x['b64WriteCallMs']),
      'native decode/write ms', col(lambda x: (x['b64WriteNative']['decodeMs'], x['b64WriteNative']['writeMs'])))
print('   mem MB', mem('b64WriteMem'))
print('B read base64: call ms', col(lambda x: x['b64ReadCallMs']), 'decode ms', col(lambda x: x['b64DecodeMs']),
      'native read/encode ms', col(lambda x: (x['b64ReadNative']['readMs'], x['b64ReadNative']['encodeMs'])), 'ok', col(lambda x: x['b64RoundTripOk']))
print('   mem MB', mem('b64ReadMem'))
print('C fetch GET ms', col(lambda x: x['fetchGetMs']), 'ok', col(lambda x: x['fetchGetOk']))
print('   mem MB', mem('fetchGetMem'))
print('D fetch PUT ms', col(lambda x: x['fetchPutMs']), 'via', col(lambda x: x['fetchPut'].get('via')), 'ok', col(lambda x: x['fetchPutOk']))
print('   mem MB', mem('fetchPutMem'))
print('fallbacks', r['fallbacks'])
for k, v in r['bodies'].items(): print('body', k, '->', v.get('via'), v.get('bytes'), v.get('error', ''))
print('xhr PUT Blob ->', r['xhrBlob'].get('via'), r['xhrBlob'].get('bytes'))
for k in ['postMessageUint8Array', 'postMessageArrayBuffer', 'postMessageBlob']: print(k, '->', r[k])
