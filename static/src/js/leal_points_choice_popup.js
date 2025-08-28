/** @odoo-module **/
import { _t } from "@web/core/l10n/translation";
import { Component, useState } from "@odoo/owl";
import { Dialog } from "@web/core/dialog/dialog";

export class LealPointsChoicePopup extends Component {
    static template = "Plugin_Leal.LealPointsChoicePopup";
    static components = { Dialog };
    setup() {
        super.setup();
        this.state = useState({
            montoRedimir: this.props.valorPesos,
        });
    }

    onInputChange(ev) {
        console.log("Nuevo valor a redimir:", ev.target.value);
        this.state.montoRedimir = parseInt(ev.target.value) || 0;
    }

    confirmAll() {
        this.props.getPayload({ confirmed: true, useAll: true, monto: this.props.valorPesos });
        this.props.close();
        // console.log("Redimiendo todo el monto: ", { confirmed: true, useAll: true, monto: this.props.valorPesos });
        // if (this.props.resolve) {
        //     console.log("Redimiendo todo el monto: ", { confirmed: true, useAll: true, monto: this.props.valorPesos });
        //     this.props.resolve({ confirmed: true, useAll: true, monto: this.props.valorPesos });
        // }
        // if (this.props.close) {
        //     this.props.close();
        // }
    }

    confirmMonto() {
        this.props.getPayload({ confirmed: true, useAll: false, monto: this.state.montoRedimir });
        this.props.close();
        // if (this.props.resolve) {
        //     this.props.resolve({ confirmed: true, useAll: false, monto: this.state.montoRedimir });
        // }
        // if (this.props.close) {
        //     this.props.close();
        // }
    }

    cancel() {
        this.props.getPayload({ confirmed: false });
        this.props.close();
        // if (this.props.resolve) {
        //     this.props.resolve({ confirmed: false });
        // }
        // if (this.props.close) {
        //     this.props.close();
        // }
    }
}
