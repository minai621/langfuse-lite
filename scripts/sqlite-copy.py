"""Stream a v3 SQLite table to PostgreSQL binary COPY. Diagnostics go to stderr."""
import argparse, pathlib, sqlite3, struct, sys

tables = ('lite_meta','otlp_requests','otlp_deliveries','observations','scores','datasets','dataset_items')
parser = argparse.ArgumentParser()
parser.add_argument('source',type=pathlib.Path)
parser.add_argument('table',choices=tables)
parser.add_argument('--after',type=int,default=0)
parser.add_argument('--through',type=int)
args=parser.parse_args()
db=sqlite3.connect(args.source.resolve().as_uri()+'?mode=ro',uri=True)
db.execute('BEGIN')
table=args.table
columns=db.execute(f'PRAGMA table_info({table})').fetchall()
if not columns or db.execute("SELECT value FROM lite_meta WHERE key='schema_version'").fetchone()!=('3',):
    raise ValueError('expected a v3 database')
types=[]
for _,name,kind,*_ in columns:
    if kind=='INTEGER':
        types.append('!q' if name in ('id','otlp_request_id','request_id') else '!i')
    elif kind=='REAL':
        types.append('!d')
    elif kind in ('BLOB','TEXT'):
        types.append(None)
    else:
        raise ValueError(kind)
query='SELECT '+','.join('"'+c[1].replace('"','""')+'"' for c in columns)+' FROM '+table
params=[]
if table in ('observations','otlp_requests'):
    key='id' if table=='otlp_requests' else 'otlp_request_id'
    query+=f' WHERE coalesce({key},0) >= ?'
    params.append(args.after+1 if args.after else 0)
    if args.through is not None:
        query+=f' AND coalesce({key},0)<=?'
        params.append(args.through)
out=sys.stdout.buffer.write
out(b'PGCOPY\n\xff\r\n\0'+bytes(8))
count=0
for row in db.execute(query,params):
    out(struct.pack('!h',len(row)))
    for i,(value,fmt) in enumerate(zip(row,types)):
        if value is None:
            out(struct.pack('!i',-1))
            continue
        if fmt:
            v=struct.pack(fmt,value)
        elif isinstance(value,str):
            if '\0' in value:
                raise ValueError(f'NUL in {table} row {count} column {columns[i][1]}')
            v=value.encode()
        else:
            v=value
        out(struct.pack('!i',len(v)))
        out(v)
    count+=1
    if count % (250 if table=='otlp_requests' else 10000)==0:
        print(table,count,file=sys.stderr,flush=True)
out(b'\xff\xff')
print('done',table,count,file=sys.stderr)
