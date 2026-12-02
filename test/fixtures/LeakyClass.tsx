import { Component } from "preact";

export class LeakyClass extends Component<object, { width: number }> {
  state = { width: 0 };
  onResize = () => this.setState({ width: window.innerWidth });

  componentDidMount() {
    window.addEventListener("resize", this.onResize); // never removed
  }

  render() {
    return <p>{this.state.width}</p>;
  }
}
