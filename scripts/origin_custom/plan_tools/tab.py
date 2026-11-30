import struct, sys, json
from capstone import *
ov=open('/Users/arvind/sigma-origin/rc8/x_rc8/arm9_overlays/ov014.bin','rb').read()
B=0x022007E0
def u32(a): return struct.unpack_from('<I',ov,a-B)[0]
md=Cs(CS_ARCH_ARM,CS_MODE_THUMB)
def addfn(a):
    a&=~1
    code=ov[a-B:a-B+24]
    n=None;tab=None
    ins=list(md.disasm(code,a))
    cnt=None
    for i in ins:
        if i.mnemonic in('movs','mov') and 'r1' in i.op_str and '#' in i.op_str and cnt is None:
            cnt=int(i.op_str.split('#')[1],0)
        if i.mnemonic=='ldr' and 'pc' in i.op_str and tab is None:
            # ldr r0,[pc,#x]
            imm=int(i.op_str.split('#')[1].strip(']'),0)
            la=((i.address+4)&~3)+imm
            tab=u32(la)
        if i.mnemonic=='bx' : break
    return cnt,tab,ins
def events(a):
    cnt,tab,ins=addfn(a)
    if tab is None: return None
    return [(u32(tab+8*i),u32(tab+8*i+4)) for i in range(cnt)]
if __name__=='__main__':
    T=0x0224FF2C
    out={}
    for i in range(328):
        e=u32(T+4*i)
        if e==0: out[i]=None;continue
        try: ev=events(e)
        except Exception as ex: ev=str(ex)
        out[i]=(hex(e),ev)
    json.dump(out,open('abil.json','w'))
    for i in (2,10,17,22,26,29,31,37,47,70,78,98,112,115,224,278): print(i,out[i])
