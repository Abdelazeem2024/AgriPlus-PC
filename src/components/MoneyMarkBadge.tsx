import { useApp } from '../store/AppContext';
import { allMoneyMarks } from '../lib/moneyMarks';
import MoneyMarkList from './MoneyMarkList';

/**
 * AG-P2-E/D3c: وسم الغموض الظاهر على السجل نفسه.
 *
 * النص الخام والقراءتان كما في لوحة اللوحة، وتُمحى بضغطة واحدة تختار القيمة الصحيحة
 * (وتُكتب في القاعدة مع سطر تدقيق).
 */
export default function MoneyMarkBadge({ table, id }: { table: string; id: string }) {
  const { data, resolveMoneyMark } = useApp();
  const mark = allMoneyMarks(data).find(m => m.table === table && String(m.id) === String(id));
  if (!mark) return null;
  return (
    <div className="mt-1">
      <MoneyMarkList marks={[mark]} onResolve={resolveMoneyMark} compact />
    </div>
  );
}
