# Kitchen rules

Every rule the kitchen keeps and the check in `bun verify` that protects it.
A rule missing from this table has no protection.

| Rule | Protected by |
| --- | --- |
| An order is beef or veggie, 1 to 5 sausages | types (`Sausage`, `Qty`), `Qty` schema property |
| We only sell what's in stock | stock property |
| The grill holds 4 sausages at most | grill property |
| Open from 11:00 until 23:00 | opening-hours property |
| Nothing is served before it's grilled | types (`serve` takes `Grilling`) |
