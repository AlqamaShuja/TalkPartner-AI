import { Card, Empty, Flex, Input, Segmented, Table, Tag, Typography } from 'antd'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import SpeakButton from './SpeakButton'

/** Every word practised so far, to revise: listen, read the meaning and example, see your own sentence. */
export default function MyWords() {
  const [words, setWords] = useState(null)
  const [filter, setFilter] = useState('learned')
  const [q, setQ] = useState('')

  useEffect(() => { api.myWords().then(setWords).catch(() => setWords([])) }, [])

  const counts = useMemo(() => ({
    learned: words?.filter((w) => w.learned).length ?? 0,
    practise: words?.filter((w) => !w.learned).length ?? 0,
    all: words?.length ?? 0,
  }), [words])

  const shown = useMemo(() => (words || [])
    .filter((w) => (filter === 'all' ? true : filter === 'learned' ? w.learned : !w.learned))
    .filter((w) => !q || w.word.toLowerCase().includes(q.toLowerCase())), [words, filter, q])

  return (
    <Card title="My words – revision list" style={{ marginTop: 16 }} loading={!words}
      extra={<Typography.Text type="secondary">Roz ek baar dekh kar 🔊 se sun lein</Typography.Text>}>
      <Flex gap={12} wrap style={{ marginBottom: 12 }}>
        <Segmented value={filter} onChange={setFilter} options={[
          { value: 'learned', label: `Learned (${counts.learned})` },
          { value: 'practise', label: `Need practice (${counts.practise})` },
          { value: 'all', label: `All (${counts.all})` },
        ]} />
        <Input.Search allowClear placeholder="Search a word" style={{ width: 220 }} onChange={(e) => setQ(e.target.value)} />
      </Flex>
      {shown.length === 0 ? (
        <Empty description={filter === 'learned'
          ? 'Abhi koi word learned nahi. New Words mein sahi sentence banayen to word yahan aa jayega.'
          : 'Koi word nahi mila'} />
      ) : (
        <Table
          size="small"
          rowKey="id"
          dataSource={shown}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          columns={[
            {
              title: 'Word', dataIndex: 'word', width: 170,
              render: (w, r) => (
                <Flex vertical>
                  <SpeakButton as="link" text={w} opts={{ speed: 0.85 }}><b>{w}</b></SpeakButton>
                  {r.pronunciation && <Typography.Text type="secondary" style={{ fontSize: 12 }}>/{r.pronunciation}/</Typography.Text>}
                </Flex>
              ),
            },
            { title: 'Meaning', dataIndex: 'meaning_en' },
            {
              title: 'Example', dataIndex: 'example',
              render: (e, r) => (
                <Flex vertical gap={2}>
                  <Flex gap={6} align="start">
                    <SpeakButton text={e} />
                    <Typography.Text italic>{e}</Typography.Text>
                  </Flex>
                  {r.my_sentence && <Typography.Text type="secondary" style={{ fontSize: 12 }}>Aap ne kaha: “{r.my_sentence}”</Typography.Text>}
                </Flex>
              ),
            },
            {
              title: 'Status', width: 120,
              render: (_, r) => (
                <Flex vertical gap={4} align="start">
                  {r.learned ? <Tag color="green">Learned</Tag> : <Tag color="orange">Practise</Tag>}
                  {r.due && <Tag color="blue">Review today</Tag>}
                </Flex>
              ),
            },
            { title: 'Last seen', dataIndex: 'last_seen', width: 105 },
          ]}
        />
      )}
    </Card>
  )
}
