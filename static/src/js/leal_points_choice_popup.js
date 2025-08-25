/** @odoo-module **/
import { AbstractAwaitablePopup } from "@point_of_sale/app/utils/abstract_awaitable_popup";;
import { _t } from "@web/core/l10n/translation";

export class LealPointsChoicePopup extends AbstractAwaitablePopup {
    static template = "LealPointsChoicePopup";

    setup() {
        super.setup();
        this.state = {
            montoRedimir: this.props.valorPesos,
        };
    }

    onInputChange(ev) {
        this.state.montoRedimir = parseInt(ev.target.value) || 0;
    }

    confirmAll() {
        if (this.props.resolve) {
            this.props.resolve({ confirmed: true, useAll: true, monto: this.props.valorPesos });
        }
        if (this.props.close) {
            this.props.close();
        }
    }

    confirmMonto() {
        if (this.props.resolve) {
            this.props.resolve({ confirmed: true, useAll: false, monto: this.state.montoRedimir });
        }
        if (this.props.close) {
            this.props.close();
        }
    }

    cancel() {
        if (this.props.resolve) {
            this.props.resolve({ confirmed: false });
        }
        if (this.props.close) {
            this.props.close();
        }
    }
}
